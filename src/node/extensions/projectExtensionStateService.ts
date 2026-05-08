import * as path from "path";
import { mkdir, readFile } from "fs/promises";
import { execFile } from "child_process";
import { promisify } from "util";
import * as jsonc from "jsonc-parser";
import writeFileAtomic from "write-file-atomic";
import {
  PROJECT_EXTENSION_STATE_SCHEMA_VERSION,
  normalizeProjectExtensionState,
  type NormalizeProjectExtensionStateResult,
} from "@/common/extensions/projectExtensionState";
import type { ExtensionStateRecord, GrantRecord } from "@/common/extensions/globalExtensionState";
import { log } from "@/node/services/log";

const execFileAsync = promisify(execFile);

const PROJECT_EXTENSION_STATE_DIR = ".mux";
const PROJECT_EXTENSION_STATE_FILE = "extensions.local.jsonc";

interface ProjectExtensionStateOnDisk {
  schemaVersion: typeof PROJECT_EXTENSION_STATE_SCHEMA_VERSION;
  rootTrusted?: boolean;
  extensions?: Record<string, ExtensionStateRecord>;
}

function gitExcludePatternFor(worktreeRoot: string, stateFilePath: string): string | null {
  const relative = path.relative(worktreeRoot, stateFilePath);
  if (
    relative.length === 0 ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return null;
  }
  return relative.split(path.sep).join("/");
}

// Persists per-project Trusted Extension Root flag plus per-Extension
// enablement and Grant Records to <project>/.mux/extensions.local.jsonc via
// write-file-atomic. Validation and self-healing live in the pure
// normalizeProjectExtensionState module.
//
// Invariants:
// - Empty/missing/malformed state never implies trust or grants.
// - rootTrusted defaults to false when no record exists.
// - Unknown future schemaVersion values are preserved on disk on load; only
//   an explicit mutation rewrites the file at the current schemaVersion.
// - First write of the state file ensures it is gitignored via the local
//   `.git/info/exclude` (per-clone, not committed) so trust decisions stay
//   machine-local.
export class ProjectExtensionStateService {
  private writeQueue: Promise<unknown> = Promise.resolve();

  filePathFor(projectPath: string): string {
    return path.join(projectPath, PROJECT_EXTENSION_STATE_DIR, PROJECT_EXTENSION_STATE_FILE);
  }

  async load(projectPath: string): Promise<NormalizeProjectExtensionStateResult> {
    const raw = await this.readRaw(projectPath);
    return normalizeProjectExtensionState(raw);
  }

  async isRootTrusted(projectPath: string): Promise<boolean> {
    return (await this.load(projectPath)).state.rootTrusted;
  }

  async setRootTrusted(projectPath: string, trusted: boolean): Promise<void> {
    await this.enqueue(async () => {
      const { state } = await this.load(projectPath);
      await this.write(projectPath, trusted, state.extensions);
    });
  }

  async setEnabled(projectPath: string, extensionId: string, enabled: boolean): Promise<void> {
    await this.mutateRecord(projectPath, extensionId, (record) => ({ ...record, enabled }));
  }

  async setGrant(projectPath: string, extensionId: string, grant: GrantRecord): Promise<void> {
    await this.mutateRecord(projectPath, extensionId, (record) => ({ ...record, grant }));
  }

  async removeGrant(projectPath: string, extensionId: string): Promise<void> {
    await this.mutateRecord(projectPath, extensionId, ({ enabled }) => ({ enabled }));
  }

  async forget(projectPath: string, extensionId: string): Promise<void> {
    await this.mutateRecord(projectPath, extensionId, () => null);
  }

  private async enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  private async readRaw(projectPath: string): Promise<unknown> {
    const filePath = this.filePathFor(projectPath);
    let content: string;
    try {
      content = await readFile(filePath, "utf-8");
    } catch {
      return undefined;
    }
    const errors: jsonc.ParseError[] = [];
    const parsed: unknown = jsonc.parse(content, errors) as unknown;
    if (errors.length > 0) {
      log.warn("[extensions] Failed to parse project extension state (JSONC parse errors)", {
        filePath,
        errorCount: errors.length,
      });
      return {};
    }
    return parsed;
  }

  private async mutateRecord(
    projectPath: string,
    extensionId: string,
    fn: (current: ExtensionStateRecord) => ExtensionStateRecord | null
  ): Promise<void> {
    await this.enqueue(async () => {
      const { state } = await this.load(projectPath);
      const next = fn(state.extensions[extensionId] ?? {});
      const extensions = { ...state.extensions };
      if (next == null || (next.enabled === undefined && next.grant === undefined)) {
        delete extensions[extensionId];
      } else {
        extensions[extensionId] = next;
      }
      await this.write(projectPath, state.rootTrusted, extensions);
    });
  }

  private async write(
    projectPath: string,
    rootTrusted: boolean,
    extensions: Record<string, ExtensionStateRecord>
  ): Promise<void> {
    const filePath = this.filePathFor(projectPath);
    await mkdir(path.dirname(filePath), { recursive: true });

    const onDisk: ProjectExtensionStateOnDisk = {
      schemaVersion: PROJECT_EXTENSION_STATE_SCHEMA_VERSION,
    };
    if (rootTrusted) {
      onDisk.rootTrusted = true;
    }
    if (Object.keys(extensions).length > 0) {
      onDisk.extensions = extensions;
    }

    await writeFileAtomic(filePath, JSON.stringify(onDisk, null, 2) + "\n", "utf-8");
    await this.ensureGitignored(projectPath);
  }

  private async ensureGitignored(projectPath: string): Promise<void> {
    try {
      const insideRes = await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"], {
        cwd: projectPath,
        timeout: 10_000,
      });
      if (insideRes.stdout.trim() !== "true") {
        return;
      }

      const worktreeRootRes = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
        cwd: projectPath,
        timeout: 10_000,
      });
      const worktreeRootRaw = worktreeRootRes.stdout.trim();
      if (worktreeRootRaw.length === 0) {
        return;
      }
      const worktreeRoot = path.resolve(projectPath, worktreeRootRaw);
      const excludePattern = gitExcludePatternFor(worktreeRoot, this.filePathFor(projectPath));
      if (excludePattern == null) {
        return;
      }

      const excludePathRes = await execFileAsync(
        "git",
        ["rev-parse", "--git-path", "info/exclude"],
        { cwd: projectPath, timeout: 10_000 }
      );
      const excludePathRaw = excludePathRes.stdout.trim();
      if (excludePathRaw.length === 0) {
        return;
      }
      const excludeFilePath = path.isAbsolute(excludePathRaw)
        ? excludePathRaw
        : path.join(projectPath, excludePathRaw);

      let existing = "";
      try {
        existing = await readFile(excludeFilePath, "utf-8");
      } catch {
        // Missing exclude file is OK.
      }

      const existingPatterns = new Set(
        existing
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
      );
      if (existingPatterns.has(excludePattern)) {
        return;
      }

      const needsNewline = existing.length > 0 && !existing.endsWith("\n");
      const updated = existing + (needsNewline ? "\n" : "") + excludePattern + "\n";

      await mkdir(path.dirname(excludeFilePath), { recursive: true });
      await writeFileAtomic(excludeFilePath, updated, "utf-8");
    } catch (error) {
      // Best-effort only; never fail a state write because git ignore couldn't be updated.
      log.debug("[extensions] Failed to add project extension state file to git exclude", {
        projectPath,
        error,
      });
    }
  }
}
