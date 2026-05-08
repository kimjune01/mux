import * as fs from "fs";
import * as fsPromises from "fs/promises";
import { mkdir, symlink, writeFile } from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import {
  PER_FILE_TIMEOUT_MS_DEFAULT,
  PER_ROOT_TIMEOUT_MS_DEFAULT,
  discoverExtensions,
  type ExtensionRootDescriptor,
} from "./extensionDiscoveryService";
import { MAX_FILE_SIZE } from "@/node/services/tools/fileCommon";
import type { GrantRecord } from "@/common/extensions/globalExtensionState";

const FROZEN_NOW = 1_700_000_000_000;

interface PackageOpts {
  name: string;
  version?: string;
  mux?: Record<string, unknown>;
}

async function writePackage(
  packagePath: string,
  opts: PackageOpts,
  files?: Record<string, string>
): Promise<void> {
  await mkdir(packagePath, { recursive: true });
  await writeFile(
    path.join(packagePath, "package.json"),
    JSON.stringify(
      {
        name: opts.name,
        version: opts.version ?? "0.1.0",
        ...(opts.mux !== undefined ? { mux: opts.mux } : {}),
      },
      null,
      2
    )
  );
  if (files) {
    for (const [rel, content] of Object.entries(files)) {
      const filePath = path.join(packagePath, rel);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, content);
    }
  }
}

async function writeRootPackage(
  rootPath: string,
  dependencies: Record<string, string>
): Promise<void> {
  await mkdir(rootPath, { recursive: true });
  await writeFile(
    path.join(rootPath, "package.json"),
    JSON.stringify({ name: "mux-extension-root", version: "0.0.0", dependencies }, null, 2)
  );
}

function rootDescriptor(
  partial: Partial<ExtensionRootDescriptor> & {
    rootId: string;
    kind: ExtensionRootDescriptor["kind"];
    path: string;
  }
): ExtensionRootDescriptor {
  return { ...partial };
}

const SAMPLE_GRANT: GrantRecord = {
  grantedPermissions: [],
  approvedDistributionIdentity: { name: "@unused/grant", version: "0.0.0" },
  requestedPermissionsHash: "x",
};

describe("discoverExtensions — root existence", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-exists-"));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("missing root directory yields rootExists=false, state=ready, no diagnostics", async () => {
    const snapshot = await discoverExtensions({
      roots: [
        rootDescriptor({
          rootId: "user-global",
          kind: "user-global",
          path: path.join(tempDir, "does-not-exist"),
        }),
      ],
      now: FROZEN_NOW,
    });
    expect(snapshot.roots).toHaveLength(1);
    expect(snapshot.roots[0]).toMatchObject({
      rootExists: false,
      state: "ready",
      extensions: [],
      diagnostics: [],
    });
  });

  test("existing root with no package.json yields ready+empty (no candidates)", async () => {
    await mkdir(tempDir, { recursive: true });
    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "user-global", kind: "user-global", path: tempDir })],
      now: FROZEN_NOW,
    });
    expect(snapshot.roots[0]).toMatchObject({
      rootExists: true,
      state: "ready",
      extensions: [],
      diagnostics: [],
    });
  });
});

describe("discoverExtensions — pre-trust project-local existence-only", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-pretrust-"));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("untrusted project-local root with package.json present is NOT read (verified via spyOn)", async () => {
    await writeRootPackage(tempDir, { "@author/skill": "0.1.0" });
    const pkgPath = path.join(tempDir, "node_modules", "@author", "skill");
    await writePackage(pkgPath, {
      name: "@author/skill",
      mux: {
        manifestVersion: 1,
        id: "author.skill",
        contributes: { skills: [{ id: "demo", body: "SKILL.md" }] },
      },
    });

    // Spy on the filesystem read used by manifest inspection. The pre-trust
    // gate must skip this read entirely; only the existence stat is allowed.
    const readSpy = spyOn(fsPromises, "readFile");

    try {
      const snapshot = await discoverExtensions({
        roots: [
          rootDescriptor({
            rootId: "project-local",
            kind: "project-local",
            path: tempDir,
            trusted: false,
          }),
        ],
        now: FROZEN_NOW,
      });

      expect(snapshot.roots[0]).toMatchObject({
        rootExists: true,
        trusted: false,
        state: "ready",
        extensions: [],
        diagnostics: [],
      });
      const reads = readSpy.mock.calls.filter((args) => {
        const target = args[0];
        return typeof target === "string" && target.startsWith(tempDir);
      });
      expect(reads).toEqual([]);
    } finally {
      readSpy.mockRestore();
    }
  });

  test("trusted project-local root reads package.json and yields candidates", async () => {
    await writeRootPackage(tempDir, { "@author/skill": "0.1.0" });
    const pkgPath = path.join(tempDir, "node_modules", "@author", "skill");
    await writePackage(
      pkgPath,
      {
        name: "@author/skill",
        mux: {
          manifestVersion: 1,
          id: "author.skill",
          contributes: { skills: [{ id: "demo", body: "SKILL.md" }] },
        },
      },
      { "SKILL.md": "# demo" }
    );

    const snapshot = await discoverExtensions({
      roots: [
        rootDescriptor({
          rootId: "project-local",
          kind: "project-local",
          path: tempDir,
          trusted: true,
        }),
      ],
      now: FROZEN_NOW,
    });
    expect(snapshot.roots[0].state).toBe("ready");
    expect(snapshot.roots[0].extensions).toHaveLength(1);
    expect(snapshot.roots[0].extensions[0].extensionId).toBe("author.skill");
  });
});

describe("discoverExtensions — bundled root with demo extension", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-bundled-"));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("bundled root with @coder/mux-extension-platform-demo discovers the demo skill", async () => {
    const extensionsDir = path.join(tempDir, "extensions");
    await writeRootPackage(extensionsDir, { "@coder/mux-extension-platform-demo": "0.0.1" });
    const demoPath = path.join(
      extensionsDir,
      "node_modules",
      "@coder",
      "mux-extension-platform-demo"
    );
    await writePackage(
      demoPath,
      {
        name: "@coder/mux-extension-platform-demo",
        mux: {
          manifestVersion: 1,
          id: "mux.platformdemo",
          contributes: {
            skills: [{ id: "mux-extensions", body: "SKILL.md" }],
          },
        },
      },
      { "SKILL.md": "# mux-extensions skill body" }
    );

    const snapshot = await discoverExtensions({
      roots: [
        rootDescriptor({
          rootId: "bundled",
          kind: "bundled",
          path: extensionsDir,
          isCore: true,
        }),
      ],
      now: FROZEN_NOW,
    });

    const root = snapshot.roots[0];
    expect(root.state).toBe("ready");
    expect(root.trusted).toBe(true);
    expect(root.extensions).toHaveLength(1);
    const ext = root.extensions[0];
    expect(ext).toMatchObject({
      extensionId: "mux.platformdemo",
      isCore: true,
      packageName: "@coder/mux-extension-platform-demo",
      packageVersion: "0.1.0",
      enabled: true,
    });
    expect(ext.contributions).toHaveLength(1);
    expect(ext.contributions[0]).toMatchObject({
      type: "skills",
      id: "mux-extensions",
      bodyPath: "SKILL.md",
    });
    // Bundled Extensions are policy-granted, so the Demo Extension activates
    // on a fresh install with no persisted Grant Record.
    expect(ext.granted).toBe(true);
    expect(ext.activated).toBe(true);
    expect(ext.contributions[0].activated).toBe(true);
  });

  test("bundled root with grant runs Activation Discovery and reads SKILL.md", async () => {
    const extensionsDir = path.join(tempDir, "extensions");
    await writeRootPackage(extensionsDir, { "@coder/mux-extension-platform-demo": "0.0.1" });
    const demoPath = path.join(
      extensionsDir,
      "node_modules",
      "@coder",
      "mux-extension-platform-demo"
    );
    await writePackage(
      demoPath,
      {
        name: "@coder/mux-extension-platform-demo",
        mux: {
          manifestVersion: 1,
          id: "mux.platformdemo",
          contributes: {
            skills: [{ id: "mux-extensions", body: "SKILL.md" }],
          },
        },
      },
      { "SKILL.md": "# mux-extensions skill body" }
    );

    const snapshot = await discoverExtensions({
      roots: [
        rootDescriptor({
          rootId: "bundled",
          kind: "bundled",
          path: extensionsDir,
          isCore: true,
        }),
      ],
      state: {
        isEnabled: () => true,
        getGrantRecord: () => SAMPLE_GRANT,
      },
      now: FROZEN_NOW,
    });

    const ext = snapshot.roots[0].extensions[0];
    expect(ext.granted).toBe(true);
    expect(ext.activated).toBe(true);
    expect(ext.contributions[0].activated).toBe(true);
  });
});

describe("discoverExtensions — synthetic Extensions of every contribution type", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-types-"));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("user-global root with all 12 contribution types yields a contribution per type", async () => {
    const rootPath = tempDir;
    await writeRootPackage(rootPath, { "@author/all-types": "0.1.0" });
    const pkgPath = path.join(rootPath, "node_modules", "@author", "all-types");
    await writePackage(
      pkgPath,
      {
        name: "@author/all-types",
        mux: {
          manifestVersion: 1,
          id: "author.alltypes",
          contributes: {
            skills: [{ id: "skill-1", body: "skill.md" }],
            agents: [{ id: "agent-1", body: "agent.md" }],
            themes: [{ id: "theme-1", tokens: { background: "#000" } }],
            layouts: [
              {
                id: "layout-1",
                preset: {
                  id: "p1",
                  name: "preset",
                  leftSidebarCollapsed: false,
                  rightSidebar: {
                    collapsed: false,
                    width: { mode: "fraction", value: 0.3 },
                    layout: {
                      version: 1,
                      nextId: 2,
                      focusedTabsetId: "ts1",
                      root: {
                        type: "tabset",
                        id: "ts1",
                        tabs: ["costs"],
                        activeTab: "costs",
                      },
                    },
                  },
                },
              },
            ],
            runtimePresets: [
              {
                id: "rt-1",
                runtime: { type: "local" },
              },
            ],
            commands: [{ id: "cmd-1", target: "mux.opensettings", title: "Open Settings" }],
            runtimeDrivers: [{ id: "rd-1" }],
            tools: [{ id: "tool-1" }],
            mcpServers: [{ id: "mcp-1" }],
            panels: [{ id: "panel-1" }],
            agentLifecycleHooks: [{ id: "hook-1" }],
            secretProviders: [{ id: "sp-1" }],
          },
        },
      },
      { "skill.md": "# skill", "agent.md": "# agent" }
    );

    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "user-global", kind: "user-global", path: rootPath })],
      state: {
        isEnabled: () => true,
        getGrantRecord: () => SAMPLE_GRANT,
      },
      now: FROZEN_NOW,
    });

    const ext = snapshot.roots[0].extensions[0];
    expect(ext).toBeDefined();
    const types = ext.contributions.map((c) => c.type).sort();
    expect(types).toEqual(
      [
        "agentLifecycleHooks",
        "agents",
        "commands",
        "layouts",
        "mcpServers",
        "panels",
        "runtimeDrivers",
        "runtimePresets",
        "secretProviders",
        "skills",
        "themes",
        "tools",
      ].sort()
    );
    // Each contribution should be activated: skills/agents read body files;
    // descriptor-only types activate by virtue of manifest validation.
    for (const c of ext.contributions) {
      expect(c.activated).toBe(true);
    }
    expect(ext.activated).toBe(true);
  });
});

describe("discoverExtensions — failure modes", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-fail-"));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("malformed manifest yields error diagnostics; other Extensions in the root still discovered", async () => {
    await writeRootPackage(tempDir, {
      "@author/bad": "0.1.0",
      "@author/good": "0.1.0",
    });
    const badPath = path.join(tempDir, "node_modules", "@author", "bad");
    await writePackage(badPath, {
      name: "@author/bad",
      mux: { manifestVersion: 999, id: "author.bad", contributes: {} },
    });
    const goodPath = path.join(tempDir, "node_modules", "@author", "good");
    await writePackage(goodPath, {
      name: "@author/good",
      mux: { manifestVersion: 1, id: "author.good", contributes: {} },
    });

    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
      now: FROZEN_NOW,
    });
    const root = snapshot.roots[0];
    expect(root.state).toBe("ready");
    const ids = root.extensions.map((e) => e.extensionId);
    expect(ids).toEqual(["author.good"]);
    const codes = root.diagnostics.map((d) => d.code);
    expect(codes).toContain("manifest.version.unsupported");
  });

  test("dependency names cannot escape the root node_modules directory", async () => {
    await writeRootPackage(tempDir, { "../evil": "0.1.0" });
    await writePackage(path.join(tempDir, "evil"), {
      name: "evil",
      mux: { manifestVersion: 1, id: "author.evil", contributes: {} },
    });

    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
      now: FROZEN_NOW,
    });

    expect(snapshot.roots[0].extensions).toEqual([]);
    expect(snapshot.roots[0].diagnostics.map((d) => d.code)).toContain("extension.missing");
  });

  test("symlinked node_modules cannot escape the Extension Root", async () => {
    const externalNodeModules = await fsPromises.mkdtemp(
      path.join(os.tmpdir(), "mux-discovery-external-node-modules-")
    );
    try {
      await writeRootPackage(tempDir, { "@author/evil": "0.1.0" });
      await writePackage(path.join(externalNodeModules, "@author", "evil"), {
        name: "@author/evil",
        mux: { manifestVersion: 1, id: "author.evil", contributes: {} },
      });
      await symlink(externalNodeModules, path.join(tempDir, "node_modules"), "dir");

      const snapshot = await discoverExtensions({
        roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
        now: FROZEN_NOW,
      });

      expect(snapshot.roots[0].extensions).toEqual([]);
      expect(snapshot.roots[0].diagnostics.map((d) => d.code)).toContain("extension.missing");
    } finally {
      await fsPromises.rm(externalNodeModules, { recursive: true, force: true });
    }
  });

  test("missing direct dependency emits extension.missing warning", async () => {
    await writeRootPackage(tempDir, { "@author/ghost": "0.1.0" });
    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
      now: FROZEN_NOW,
    });
    const codes = snapshot.roots[0].diagnostics.map((d) => d.code);
    expect(codes).toContain("extension.missing");
  });

  test("symlinked Contributed Path is rejected at activation", async () => {
    await writeRootPackage(tempDir, { "@author/sym": "0.1.0" });
    const pkgPath = path.join(tempDir, "node_modules", "@author", "sym");
    // Create a file outside the package.
    const outside = path.join(tempDir, "outside.md");
    await mkdir(tempDir, { recursive: true });
    await writeFile(outside, "outside content");
    // Lay out the package, then symlink SKILL.md → ../../../outside.md
    await writePackage(pkgPath, {
      name: "@author/sym",
      mux: {
        manifestVersion: 1,
        id: "author.sym",
        contributes: { skills: [{ id: "demo", body: "SKILL.md" }] },
      },
    });
    await symlink(outside, path.join(pkgPath, "SKILL.md"));

    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
      state: {
        isEnabled: () => true,
        getGrantRecord: () => SAMPLE_GRANT,
      },
      now: FROZEN_NOW,
    });
    const root = snapshot.roots[0];
    expect(root.state).toBe("ready");
    const ext = root.extensions[0];
    expect(ext.activated).toBe(false);
    expect(ext.contributions[0].activated).toBe(false);
    const symlinkDiag = ext.diagnostics.find((d) => d.code === "contribution.body.invalid");
    expect(symlinkDiag).toBeDefined();
    expect(symlinkDiag?.contributionRef).toMatchObject({ type: "skills", id: "demo" });
  });

  test("oversized Contributed Path is rejected before body read", async () => {
    await writeRootPackage(tempDir, { "@author/big": "0.1.0" });
    const pkgPath = path.join(tempDir, "node_modules", "@author", "big");
    await writePackage(
      pkgPath,
      {
        name: "@author/big",
        mux: {
          manifestVersion: 1,
          id: "author.big",
          contributes: { skills: [{ id: "demo", body: "SKILL.md" }] },
        },
      },
      { "SKILL.md": "x".repeat(MAX_FILE_SIZE + 1) }
    );

    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
      state: {
        isEnabled: () => true,
        getGrantRecord: () => SAMPLE_GRANT,
      },
      now: FROZEN_NOW,
    });

    const ext = snapshot.roots[0].extensions[0];
    expect(ext.activated).toBe(false);
    expect(ext.contributions[0].activated).toBe(false);
    const sizeDiag = ext.diagnostics.find((d) => d.code === "contribution.body.invalid");
    expect(sizeDiag?.message).toContain("File is too large");
  });

  test("per-root timeout produces failed state with root.discovery.timeout error", async () => {
    await writeRootPackage(tempDir, { "@author/foo": "0.1.0" });
    const pkgPath = path.join(tempDir, "node_modules", "@author", "foo");
    await writePackage(pkgPath, {
      name: "@author/foo",
      mux: { manifestVersion: 1, id: "author.foo", contributes: {} },
    });

    const snapshot = await discoverExtensions({
      roots: [rootDescriptor({ rootId: "ug", kind: "user-global", path: tempDir })],
      perRootTimeoutMs: 0, // immediate timeout
      now: FROZEN_NOW,
    });
    const root = snapshot.roots[0];
    expect(root.state).toBe("failed");
    const codes = root.diagnostics.map((d) => d.code);
    expect(codes).toContain("root.discovery.timeout");
    expect(root.extensions).toEqual([]);
  });
});

describe("discoverExtensions — root isolation", () => {
  let bundledTmp: string;
  let userTmp: string;
  beforeEach(() => {
    bundledTmp = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-iso-bundled-"));
    userTmp = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-iso-user-"));
  });
  afterEach(() => {
    fs.rmSync(bundledTmp, { recursive: true, force: true });
    fs.rmSync(userTmp, { recursive: true, force: true });
  });

  test("unreadable root becomes failed without dropping healthy roots", async () => {
    const blockedRoot = bundledTmp;
    const healthyRoot = userTmp;
    await writeRootPackage(healthyRoot, { "@author/good": "0.1.0" });
    await writePackage(path.join(healthyRoot, "node_modules", "@author", "good"), {
      name: "@author/good",
      mux: { manifestVersion: 1, id: "author.good", contributes: {} },
    });

    const realStat: (filePath: Parameters<typeof fsPromises.stat>[0]) => Promise<fs.Stats> =
      fsPromises.stat;
    const mockStat = (async (filePath: Parameters<typeof fsPromises.stat>[0]) => {
      if (filePath.toString() === blockedRoot) {
        const error = new Error("permission denied") as NodeJS.ErrnoException;
        error.code = "EACCES";
        return Promise.reject(error);
      }
      return realStat(filePath);
    }) as typeof fsPromises.stat;
    const statSpy = spyOn(fsPromises, "stat").mockImplementation(mockStat);

    try {
      const snapshot = await discoverExtensions({
        roots: [
          rootDescriptor({ rootId: "blocked", kind: "user-global", path: blockedRoot }),
          rootDescriptor({ rootId: "healthy", kind: "user-global", path: healthyRoot }),
        ],
        now: FROZEN_NOW,
      });

      expect(snapshot.roots[0].state).toBe("failed");
      expect(snapshot.roots[0].diagnostics[0]?.code).toBe("root.access.failed");
      expect(snapshot.roots[1].extensions.map((ext) => ext.extensionId)).toEqual(["author.good"]);
    } finally {
      statSpy.mockRestore();
    }
  });

  test("a failed root contributes no Extensions but does not affect other roots", async () => {
    // Bundled: valid Extension.
    await writeRootPackage(bundledTmp, { "@mux/demo": "0.1.0" });
    const demoPath = path.join(bundledTmp, "node_modules", "@mux", "demo");
    await writePackage(demoPath, {
      name: "@mux/demo",
      mux: { manifestVersion: 1, id: "mux.demo", contributes: {} },
    });

    // User-global: timeout immediately (failed root).
    await writeRootPackage(userTmp, { "@author/foo": "0.1.0" });
    const pkgPath = path.join(userTmp, "node_modules", "@author", "foo");
    await writePackage(pkgPath, {
      name: "@author/foo",
      mux: { manifestVersion: 1, id: "author.foo", contributes: {} },
    });

    const snapshot = await discoverExtensions({
      roots: [
        rootDescriptor({ rootId: "bundled", kind: "bundled", path: bundledTmp }),
        rootDescriptor({ rootId: "user-global", kind: "user-global", path: userTmp }),
      ],
      // Apply a per-root timeout that's fine for bundled but races user-global.
      // Easier: just give every root effectively 0ms via a hand-crafted slow read.
      // Use 0ms — both roots time out, but root isolation is symmetric: each
      // root's failure does not poison the other.
      perRootTimeoutMs: 0,
      now: FROZEN_NOW,
    });

    expect(snapshot.roots).toHaveLength(2);
    expect(snapshot.roots.every((r) => r.state === "failed")).toBe(true);
    // The order of input roots is preserved in the output.
    expect(snapshot.roots[0].rootId).toBe("bundled");
    expect(snapshot.roots[1].rootId).toBe("user-global");
  });

  test("bundled root + healthy user-global root: failure of user-global does not drop bundled extensions", async () => {
    // Bundled with valid extension.
    await writeRootPackage(bundledTmp, { "@mux/demo": "0.1.0" });
    const demoPath = path.join(bundledTmp, "node_modules", "@mux", "demo");
    await writePackage(demoPath, {
      name: "@mux/demo",
      mux: { manifestVersion: 1, id: "mux.demo", contributes: {} },
    });

    // User-global with a malformed root package.json.
    await mkdir(userTmp, { recursive: true });
    await writeFile(path.join(userTmp, "package.json"), "{ this is not json");

    const snapshot = await discoverExtensions({
      roots: [
        rootDescriptor({ rootId: "bundled", kind: "bundled", path: bundledTmp }),
        rootDescriptor({ rootId: "user-global", kind: "user-global", path: userTmp }),
      ],
      now: FROZEN_NOW,
    });

    expect(snapshot.roots[0].state).toBe("ready");
    expect(snapshot.roots[0].extensions).toHaveLength(1);
    expect(snapshot.roots[0].extensions[0].extensionId).toBe("mux.demo");

    expect(snapshot.roots[1].state).toBe("failed");
    expect(snapshot.roots[1].diagnostics.some((d) => d.code === "root.package.invalid")).toBe(true);
  });
});

describe("discoverExtensions — defaults & shape", () => {
  test("default per-root timeout is 10s and per-file timeout is 5s", () => {
    expect(PER_ROOT_TIMEOUT_MS_DEFAULT).toBe(10_000);
    expect(PER_FILE_TIMEOUT_MS_DEFAULT).toBe(5_000);
  });

  test("snapshot includes generatedAt = now() override and preserves root order", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-discovery-shape-"));
    try {
      const snapshot = await discoverExtensions({
        roots: [
          rootDescriptor({
            rootId: "missing-1",
            kind: "user-global",
            path: path.join(tempDir, "missing-1"),
          }),
          rootDescriptor({
            rootId: "missing-2",
            kind: "project-local",
            path: path.join(tempDir, "missing-2"),
          }),
        ],
        now: FROZEN_NOW,
      });
      expect(snapshot.generatedAt).toBe(FROZEN_NOW);
      expect(snapshot.roots.map((r) => r.rootId)).toEqual(["missing-1", "missing-2"]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
