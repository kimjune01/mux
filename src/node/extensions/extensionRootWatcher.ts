import * as fs from "fs";

import type { ExtensionRootDescriptor } from "@/node/extensions/extensionDiscoveryService";
import { log as defaultLog, type Logger } from "@/node/services/log";

export const ROOT_WATCHER_DEBOUNCE_MS_DEFAULT = 500;

// `bun add`/`npm install` mutates package.json plus the package-manager-specific
// lockfile; observing any of these flips us into a debounced reload.
const RELEVANT_FILENAMES = new Set([
  "package.json",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
]);

export type WatchFn = (
  target: string,
  options: fs.WatchOptions,
  listener: (event: fs.WatchEventType, filename: string | null) => void
) => fs.FSWatcher;

export interface ExtensionRootWatcherOptions {
  /** Invoked once per debounce window when an eligible event is observed. */
  onChange: () => void;
  /** Override the 500ms default; useful for tests. */
  debounceMs?: number;
  /** Override fs.watch for tests / forced graceful-degradation paths. */
  watchFn?: WatchFn;
  /** Inject a logger; defaults to the project-wide logger. */
  log?: Pick<Logger, "debug">;
}

// Watches the root manifest + lockfile for each eligible Extension Root.
// Bundled roots are never watched (they can only change via app upgrade);
// project-local roots are watched only while their Trusted Extension Root flag
// is set, and watchers are torn down when the flag flips off. fs.watch failures
// degrade silently to a debug log; the user falls back to manual Reload.
export class ExtensionRootWatcher {
  private readonly active = new Map<string, fs.FSWatcher>();
  private debounceTimer: NodeJS.Timeout | undefined;
  private readonly debounceMs: number;
  private readonly watchFn: WatchFn;
  private readonly onChange: () => void;
  private readonly log: Pick<Logger, "debug">;
  private closed = false;

  constructor(options: ExtensionRootWatcherOptions) {
    this.onChange = options.onChange;
    this.debounceMs = options.debounceMs ?? ROOT_WATCHER_DEBOUNCE_MS_DEFAULT;
    this.watchFn =
      options.watchFn ??
      ((target, watchOptions, listener) =>
        fs.watch(target, { ...watchOptions, encoding: "utf8" }, listener));
    this.log = options.log ?? defaultLog;
  }

  /**
   * Reconciles the active watcher set against the current Extension Roots.
   * Idempotent: re-passing identical eligible roots leaves their watchers in
   * place. Roots that become ineligible (untrusted project-local, vanished,
   * or now bundled) have their watchers closed.
   */
  setRoots(roots: readonly ExtensionRootDescriptor[]): void {
    if (this.closed) return;
    const eligible = new Map<string, ExtensionRootDescriptor>();
    for (const root of roots) {
      if (isWatchableRoot(root)) eligible.set(rootKey(root), root);
    }

    for (const [key, watcher] of this.active) {
      if (eligible.has(key)) continue;
      watcher.close();
      this.active.delete(key);
    }

    for (const [key, root] of eligible) {
      if (!this.active.has(key)) this.startWatcher(key, root);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const watcher of this.active.values()) watcher.close();
    this.active.clear();
    if (this.debounceTimer !== undefined) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
  }

  [Symbol.dispose](): void {
    this.close();
  }

  private startWatcher(key: string, root: ExtensionRootDescriptor): void {
    let watcher: fs.FSWatcher;
    try {
      watcher = this.watchFn(
        root.path,
        { persistent: false, recursive: false },
        (_event, filename) => this.onWatchEvent(filename)
      );
    } catch (error) {
      this.log.debug("Extension Root Watcher: fs.watch failed", root.path, error);
      return;
    }

    watcher.on("error", (error) => {
      this.log.debug("Extension Root Watcher: error event", root.path, error);
      // After an error fs.watch stops delivering events, so close + drop the
      // entry; future setRoots() calls will retry. We don't reconnect eagerly.
      if (this.active.get(key) === watcher) {
        watcher.close();
        this.active.delete(key);
      }
    });

    this.active.set(key, watcher);
  }

  private onWatchEvent(filename: string | null): void {
    // Some platforms deliver `null` for the filename; treat as relevant so we
    // never miss a real change. Otherwise filter to the manifest/lockfile set.
    if (filename !== null && !RELEVANT_FILENAMES.has(filename)) return;
    this.scheduleReload();
  }

  private scheduleReload(): void {
    if (this.closed) return;
    if (this.debounceTimer !== undefined) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      try {
        this.onChange();
      } catch (error) {
        this.log.debug("Extension Root Watcher: onChange threw", error);
      }
    }, this.debounceMs);
  }
}

function rootKey(root: ExtensionRootDescriptor): string {
  return `${root.kind}:${root.rootId}`;
}

function isWatchableRoot(root: ExtensionRootDescriptor): boolean {
  if (root.kind === "bundled") return false;
  if (root.kind === "project-local") return root.trusted === true;
  return true;
}
