import * as fs from "fs";
import { access, readFile } from "fs/promises";
import { spawnSync } from "node:child_process";
import { constants } from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { resolveBundledExtensionRoot } from "./bundledExtensionRootResolver";
import { discoverExtensions, type ExtensionRootDescriptor } from "./extensionDiscoveryService";

// Test runs from the repo root (`bun test src` invocation pattern). Relying on
// process.cwd() keeps the test compatible with the CommonJS tsconfig.main.json
// (no import.meta.dir).
const REPO_ROOT = process.cwd();
const ASSEMBLE_SCRIPT = path.join(REPO_ROOT, "scripts", "bundled-extensions.ts");
const DEMO_PKG_NAME = "@coder/mux-extension-platform-demo";
const DEMO_EXTENSION_ID = "mux.platformdemo";

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

describe("bundled-extensions-assemble", () => {
  let tempDir: string;
  let outDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-bundled-asm-"));
    outDir = path.join(tempDir, "extensions");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("assembled directory tree contains the Demo Extension and resolves correctly", async () => {
    // Run the production assemble pipeline against an isolated out-dir. This
    // is the same code path Make wires into build / static-check / dev / test.
    const result = spawnSync("bun", [ASSEMBLE_SCRIPT, "assemble", "--out", outDir], {
      cwd: REPO_ROOT,
      encoding: "utf-8",
    });
    expect(result.status).toBe(0);

    // Tree shape: <out>/package.json + <out>/node_modules/@coder/mux-extension-platform-demo/{package.json,SKILL.md}
    expect(await pathExists(path.join(outDir, "package.json"))).toBe(true);
    const demoPkgDir = path.join(outDir, "node_modules", "@coder", "mux-extension-platform-demo");
    expect(await pathExists(path.join(demoPkgDir, "package.json"))).toBe(true);
    expect(await pathExists(path.join(demoPkgDir, "SKILL.md"))).toBe(true);

    const rootPkg = JSON.parse(await readFile(path.join(outDir, "package.json"), "utf-8")) as {
      dependencies?: Record<string, string>;
    };
    expect(rootPkg.dependencies?.[DEMO_PKG_NAME]).toBeDefined();

    // Discovery Service: the assembled root must validate end-to-end as a
    // bundled root and surface the demo extension's `mux-extensions` skill.
    const root: ExtensionRootDescriptor = {
      rootId: "bundled",
      kind: "bundled",
      path: outDir,
    };
    const grantedExtensionIds = new Set<string>([DEMO_EXTENSION_ID]);
    const snapshot = await discoverExtensions({
      roots: [root],
      state: {
        isEnabled: () => true,
        getGrantRecord: ({ extensionId }) =>
          grantedExtensionIds.has(extensionId)
            ? {
                grantedPermissions: ["skill.register"],
                approvedDistributionIdentity: {
                  name: DEMO_PKG_NAME,
                  version: rootPkg.dependencies?.[DEMO_PKG_NAME] ?? "0.0.0",
                },
                requestedPermissionsHash: "test",
              }
            : undefined,
      },
    });

    expect(snapshot.roots).toHaveLength(1);
    const rootResult = snapshot.roots[0];
    expect(rootResult.state).toBe("ready");
    expect(rootResult.rootExists).toBe(true);
    expect(rootResult.diagnostics).toEqual([]);

    const demo = rootResult.extensions.find((e) => e.extensionId === DEMO_EXTENSION_ID);
    expect(demo).toBeDefined();
    expect(demo?.packageName).toBe(DEMO_PKG_NAME);
    expect(demo?.activated).toBe(true);

    const skill = demo?.contributions.find((c) => c.type === "skills" && c.id === "mux-extensions");
    expect(skill).toBeDefined();
    expect(skill?.activated).toBe(true);
    expect(skill?.bodyPath).toBe("SKILL.md");
  }, 30_000);

  test("packaged mode: resolver + assembled extraResources tree discovers Demo Extension", async () => {
    // Simulate the packaged Electron layout: electron-builder's extraResources
    // copies build/extensions into <resourcesPath>/extensions. We assemble into
    // <tempDir>/extensions, then treat tempDir as the resourcesPath and assert
    // the resolver lands on the assembled tree which Discovery can read.
    const result = spawnSync("bun", [ASSEMBLE_SCRIPT, "assemble", "--out", outDir], {
      cwd: REPO_ROOT,
      encoding: "utf-8",
    });
    expect(result.status).toBe(0);

    const resolved = resolveBundledExtensionRoot({
      isPackagedElectron: true,
      repoRoot: "/unused",
      resourcesPath: tempDir,
    });
    expect(resolved.mode).toBe("packaged");
    expect(resolved.path).toBe(outDir);
    expect(await pathExists(resolved.path)).toBe(true);

    const rootPkg = JSON.parse(await readFile(path.join(outDir, "package.json"), "utf-8")) as {
      dependencies?: Record<string, string>;
    };
    const demoVersion = rootPkg.dependencies?.[DEMO_PKG_NAME];
    expect(demoVersion).toBeDefined();

    const root: ExtensionRootDescriptor = {
      rootId: "bundled",
      kind: "bundled",
      path: resolved.path,
    };
    const snapshot = await discoverExtensions({
      roots: [root],
      state: {
        isEnabled: () => true,
        getGrantRecord: () => ({
          grantedPermissions: ["skill.register"],
          approvedDistributionIdentity: {
            name: DEMO_PKG_NAME,
            version: demoVersion ?? "0.0.0",
          },
          requestedPermissionsHash: "test",
        }),
      },
    });

    expect(snapshot.roots[0].state).toBe("ready");
    const demo = snapshot.roots[0].extensions.find((e) => e.extensionId === DEMO_EXTENSION_ID);
    expect(demo).toBeDefined();
    expect(demo?.activated).toBe(true);
  }, 30_000);
});
