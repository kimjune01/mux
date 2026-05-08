import * as fs from "fs";
import { mkdir, readFile, readdir, writeFile, access } from "fs/promises";
import { constants } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PROJECT_EXTENSION_STATE_SCHEMA_VERSION } from "@/common/extensions/projectExtensionState";
import { ProjectExtensionStateService } from "./projectExtensionStateService";

const execFileAsync = promisify(execFile);

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readExcludeFile(projectPath: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", "--git-path", "info/exclude"], {
    cwd: projectPath,
  });
  const raw = stdout.trim();
  const excludePath = path.isAbsolute(raw) ? raw : path.join(projectPath, raw);
  return await readFile(excludePath, "utf-8");
}

describe("ProjectExtensionStateService", () => {
  let projectDir: string;
  let service: ProjectExtensionStateService;

  beforeEach(() => {
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "mux-project-ext-state-"));
    service = new ProjectExtensionStateService();
  });

  afterEach(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  test("load() with no file returns empty state and no diagnostics", async () => {
    const result = await service.load(projectDir);
    expect(result.state).toEqual({
      schemaVersion: PROJECT_EXTENSION_STATE_SCHEMA_VERSION,
      rootTrusted: false,
      extensions: {},
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.schemaVersionMismatch).toBe(false);
  });

  test("setRootTrusted(true) round-trips through disk", async () => {
    await service.setRootTrusted(projectDir, true);
    const result = await service.load(projectDir);
    expect(result.state.rootTrusted).toBe(true);
    expect(await service.isRootTrusted(projectDir)).toBe(true);
  });

  test("setEnabled round-trips through disk", async () => {
    await service.setEnabled(projectDir, "publisher.alpha", false);
    const result = await service.load(projectDir);
    expect(result.state.extensions["publisher.alpha"]).toEqual({ enabled: false });
  });

  test("setGrant persists Distribution Identity + permissions hash", async () => {
    const grant = {
      grantedPermissions: ["network", "skill.register"],
      approvedDistributionIdentity: { name: "@pub/alpha", version: "1.0.0" },
      requestedPermissionsHash: "deadbeef",
    };
    await service.setGrant(projectDir, "publisher.alpha", grant);
    const result = await service.load(projectDir);
    expect(result.state.extensions["publisher.alpha"]).toEqual({ grant });
  });

  test("removeGrant drops grant but preserves enablement", async () => {
    await service.setEnabled(projectDir, "publisher.alpha", false);
    await service.setGrant(projectDir, "publisher.alpha", {
      grantedPermissions: [],
      approvedDistributionIdentity: { name: "@pub/alpha", version: "1.0.0" },
      requestedPermissionsHash: "abc",
    });
    await service.removeGrant(projectDir, "publisher.alpha");
    const result = await service.load(projectDir);
    expect(result.state.extensions["publisher.alpha"]).toEqual({ enabled: false });
  });

  test("forget removes the entire record", async () => {
    await service.setEnabled(projectDir, "publisher.alpha", true);
    await service.forget(projectDir, "publisher.alpha");
    const result = await service.load(projectDir);
    expect(result.state.extensions["publisher.alpha"]).toBeUndefined();
  });

  test("write produces no .tmp leftovers (atomic rename)", async () => {
    await service.setEnabled(projectDir, "publisher.alpha", true);
    const muxDir = path.join(projectDir, ".mux");
    const entries = await readdir(muxDir);
    const leftovers = entries.filter(
      (f) => f.startsWith("extensions.local.jsonc") && f !== "extensions.local.jsonc"
    );
    expect(leftovers).toEqual([]);
  });

  test("untrust round-trip: setRootTrusted(true) then setRootTrusted(false) reflects on load (caller can clear watcher)", async () => {
    await service.setRootTrusted(projectDir, true);
    expect((await service.load(projectDir)).state.rootTrusted).toBe(true);

    await service.setRootTrusted(projectDir, false);
    const after = await service.load(projectDir);
    expect(after.state.rootTrusted).toBe(false);
  });

  test("untrust preserves Grant Records on disk", async () => {
    await service.setRootTrusted(projectDir, true);
    await service.setGrant(projectDir, "publisher.alpha", {
      grantedPermissions: ["network"],
      approvedDistributionIdentity: { name: "@pub/alpha", version: "1.0.0" },
      requestedPermissionsHash: "abc",
    });
    await service.setRootTrusted(projectDir, false);
    const after = await service.load(projectDir);
    expect(after.state.rootTrusted).toBe(false);
    expect(after.state.extensions["publisher.alpha"]?.grant).toBeDefined();
  });

  test("invariant: empty/missing state never implies trust", async () => {
    expect(await service.isRootTrusted(projectDir)).toBe(false);
  });

  test("recovery: malformed (non-JSON) file → empty state, file is not deleted", async () => {
    const filePath = service.filePathFor(projectDir);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, "{ this is not valid json", "utf-8");

    const { state } = await service.load(projectDir);
    expect(state).toEqual({
      schemaVersion: PROJECT_EXTENSION_STATE_SCHEMA_VERSION,
      rootTrusted: false,
      extensions: {},
    });
    expect(await pathExists(filePath)).toBe(true);
  });

  test("recovery: unknown future schemaVersion → empty runtime state, file preserved on disk", async () => {
    const filePath = service.filePathFor(projectDir);
    await mkdir(path.dirname(filePath), { recursive: true });
    const futureBlock = {
      schemaVersion: 99,
      rootTrusted: true,
      extensions: { "publisher.future": { enabled: true, somethingNew: 1 } },
    };
    await writeFile(filePath, JSON.stringify(futureBlock), "utf-8");

    const result = await service.load(projectDir);
    expect(result.schemaVersionMismatch).toBe(true);
    expect(result.state.rootTrusted).toBe(false);
    expect(result.state.extensions).toEqual({});
    expect(
      result.diagnostics.some((d) => d.code === "extension.state.schema_version.unsupported")
    ).toBe(true);

    const onDisk = JSON.parse(await readFile(filePath, "utf-8")) as unknown;
    expect(onDisk).toEqual(futureBlock);
  });

  test("recovery: per-record validation failure drops only the bad record with info diagnostic", async () => {
    const filePath = service.filePathFor(projectDir);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        extensions: {
          "publisher.good": { enabled: true },
          "publisher.bad": { enabled: 1234 },
        },
      }),
      "utf-8"
    );
    const { state, diagnostics } = await service.load(projectDir);
    expect(state.extensions).toEqual({ "publisher.good": { enabled: true } });
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: "extension.state.record.invalid",
      severity: "info",
      extensionId: "publisher.bad",
    });
  });

  test("schemaVersion mismatch + subsequent setEnabled rewrites file at current schemaVersion", async () => {
    const filePath = service.filePathFor(projectDir);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify({
        schemaVersion: 99,
        rootTrusted: true,
        extensions: { "publisher.future": { enabled: true } },
      }),
      "utf-8"
    );
    expect((await service.load(projectDir)).schemaVersionMismatch).toBe(true);

    await service.setEnabled(projectDir, "publisher.alpha", true);
    const after = await service.load(projectDir);
    expect(after.schemaVersionMismatch).toBe(false);
    expect(after.state.extensions).toEqual({ "publisher.alpha": { enabled: true } });
    // rootTrusted from the unknown schema is treated as empty; the write does
    // not silently retain it.
    expect(after.state.rootTrusted).toBe(false);
  });

  test("first write adds .mux/extensions.local.jsonc to .git/info/exclude", async () => {
    await execFileAsync("git", ["init"], { cwd: projectDir });

    const before = await readExcludeFile(projectDir);
    expect(before).not.toContain(".mux/extensions.local.jsonc");

    await service.setRootTrusted(projectDir, true);

    const after = await readExcludeFile(projectDir);
    expect(after).toContain(".mux/extensions.local.jsonc");
  });

  test("nested project writes git exclude pattern relative to the worktree root", async () => {
    await execFileAsync("git", ["init"], { cwd: projectDir });
    const nestedProjectDir = path.join(projectDir, "subproject");
    await mkdir(nestedProjectDir, { recursive: true });

    await service.setRootTrusted(nestedProjectDir, true);

    const after = await readExcludeFile(projectDir);
    expect(after).toContain("subproject/.mux/extensions.local.jsonc");

    const { stdout } = await execFileAsync(
      "git",
      ["check-ignore", "subproject/.mux/extensions.local.jsonc"],
      { cwd: projectDir }
    );
    expect(stdout.trim()).toBe("subproject/.mux/extensions.local.jsonc");
  });

  test("idempotent gitignore: existing pattern is not duplicated", async () => {
    await execFileAsync("git", ["init"], { cwd: projectDir });

    await service.setRootTrusted(projectDir, true);
    await service.setEnabled(projectDir, "publisher.alpha", true);

    const after = await readExcludeFile(projectDir);
    const occurrences = after.split(".mux/extensions.local.jsonc").length - 1;
    expect(occurrences).toBe(1);
  });

  test("non-git project: write succeeds silently without gitignore changes", async () => {
    await service.setRootTrusted(projectDir, true);
    expect((await service.load(projectDir)).state.rootTrusted).toBe(true);
    expect(await pathExists(path.join(projectDir, ".git"))).toBe(false);
  });

  test("file is JSON-parseable (jsonc reads JSON)", async () => {
    await service.setRootTrusted(projectDir, true);
    await service.setEnabled(projectDir, "publisher.alpha", true);

    const filePath = service.filePathFor(projectDir);
    const content = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(content) as {
      schemaVersion: number;
      rootTrusted?: boolean;
      extensions?: Record<string, { enabled?: boolean }>;
    };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.rootTrusted).toBe(true);
    expect(parsed.extensions?.["publisher.alpha"]).toEqual({ enabled: true });
  });
});
