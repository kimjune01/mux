import { EventEmitter } from "events";
import * as fs from "fs";
import { mkdir, writeFile } from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  ExtensionRootWatcher,
  type WatchFn,
} from "./extensionRootWatcher";
import type { ExtensionRootDescriptor } from "./extensionDiscoveryService";

const noOp = (): void => undefined;

class FakeFSWatcher extends EventEmitter {
  closed = false;
  constructor(public readonly watchedPath: string) {
    super();
  }
  close(): void {
    this.closed = true;
    this.removeAllListeners();
  }
  emitChange(filename: string | null): void {
    this.emit("change", "change", filename);
  }
  emitError(err: Error): void {
    this.emit("error", err);
  }
}

interface FakeWatchHarness {
  watchFn: WatchFn;
  watchers: FakeFSWatcher[];
  failPaths: Set<string>;
}

function createFakeWatch(): FakeWatchHarness {
  const watchers: FakeFSWatcher[] = [];
  const failPaths = new Set<string>();

  const watchFn: WatchFn = (target, _opts, listener) => {
    if (failPaths.has(String(target))) {
      throw new Error(`fs.watch failed for ${String(target)}`);
    }
    const watcher = new FakeFSWatcher(String(target));
    if (listener) watcher.on("change", listener);
    watchers.push(watcher);
    return watcher as unknown as fs.FSWatcher;
  };

  return { watchFn, watchers, failPaths };
}

const bundledRoot: ExtensionRootDescriptor = {
  rootId: "bundled",
  kind: "bundled",
  path: "/fake/bundled",
  isCore: true,
};

const userGlobalRoot: ExtensionRootDescriptor = {
  rootId: "user-global",
  kind: "user-global",
  path: "/fake/user-global",
};

function projectRoot(opts: { trusted: boolean; suffix?: string }): ExtensionRootDescriptor {
  return {
    rootId: `project-local${opts.suffix ?? ""}`,
    kind: "project-local",
    path: `/fake/project${opts.suffix ?? ""}`,
    trusted: opts.trusted,
  };
}

const silentLog = { debug: noOp };

describe("ExtensionRootWatcher — eligibility", () => {
  test("does not watch bundled roots", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([bundledRoot]);
    expect(harness.watchers).toHaveLength(0);
  });

  test("watches user-global root unconditionally", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);
    expect(harness.watchers).toHaveLength(1);
    expect(harness.watchers[0].watchedPath).toBe(userGlobalRoot.path);
  });

  test("does not watch untrusted project-local roots", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([projectRoot({ trusted: false })]);
    expect(harness.watchers).toHaveLength(0);
  });

  test("watches trusted project-local roots", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([projectRoot({ trusted: true })]);
    expect(harness.watchers).toHaveLength(1);
  });
});

describe("ExtensionRootWatcher — trust transitions", () => {
  test("untrusting a project-local root tears down its watcher", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    const trusted = projectRoot({ trusted: true });
    watcher.setRoots([trusted]);
    expect(harness.watchers).toHaveLength(1);
    expect(harness.watchers[0].closed).toBe(false);

    watcher.setRoots([{ ...trusted, trusted: false }]);
    expect(harness.watchers).toHaveLength(1);
    expect(harness.watchers[0].closed).toBe(true);
  });

  test("trusting a project-local root starts a watcher", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    const untrusted = projectRoot({ trusted: false });
    watcher.setRoots([untrusted]);
    expect(harness.watchers).toHaveLength(0);

    watcher.setRoots([{ ...untrusted, trusted: true }]);
    expect(harness.watchers).toHaveLength(1);
    expect(harness.watchers[0].closed).toBe(false);
  });

  test("repeated setRoots with identical eligible roots does not restart watchers", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);
    watcher.setRoots([userGlobalRoot]);
    expect(harness.watchers).toHaveLength(1);
    expect(harness.watchers[0].closed).toBe(false);
  });
});

describe("ExtensionRootWatcher — debounce", () => {
  test("collapses rapid events into a single onChange after the debounce window", async () => {
    const harness = createFakeWatch();
    let calls = 0;
    using watcher = new ExtensionRootWatcher({
      onChange: () => {
        calls += 1;
      },
      watchFn: harness.watchFn,
      debounceMs: 30,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);

    harness.watchers[0].emitChange("package.json");
    harness.watchers[0].emitChange("bun.lock");
    harness.watchers[0].emitChange("package.json");

    expect(calls).toBe(0);
    await new Promise((r) => setTimeout(r, 60));
    expect(calls).toBe(1);
  });

  test("ignores events for unrelated filenames", async () => {
    const harness = createFakeWatch();
    let calls = 0;
    using watcher = new ExtensionRootWatcher({
      onChange: () => {
        calls += 1;
      },
      watchFn: harness.watchFn,
      debounceMs: 20,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);

    harness.watchers[0].emitChange("README.md");
    harness.watchers[0].emitChange("node_modules");

    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(0);
  });

  test("re-fires onChange for events that arrive after a previous flush", async () => {
    const harness = createFakeWatch();
    let calls = 0;
    using watcher = new ExtensionRootWatcher({
      onChange: () => {
        calls += 1;
      },
      watchFn: harness.watchFn,
      debounceMs: 20,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);

    harness.watchers[0].emitChange("package.json");
    await new Promise((r) => setTimeout(r, 40));
    expect(calls).toBe(1);

    harness.watchers[0].emitChange("package.json");
    await new Promise((r) => setTimeout(r, 40));
    expect(calls).toBe(2);
  });

  test("close cancels a pending debounced callback", async () => {
    const harness = createFakeWatch();
    let calls = 0;
    const watcher = new ExtensionRootWatcher({
      onChange: () => {
        calls += 1;
      },
      watchFn: harness.watchFn,
      debounceMs: 20,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);
    harness.watchers[0].emitChange("package.json");
    watcher.close();
    await new Promise((r) => setTimeout(r, 40));
    expect(calls).toBe(0);
  });
});

describe("ExtensionRootWatcher — graceful degradation", () => {
  test("fs.watch throwing for one root does not prevent watching the others", () => {
    const harness = createFakeWatch();
    harness.failPaths.add(userGlobalRoot.path);
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot, projectRoot({ trusted: true })]);
    expect(harness.watchers).toHaveLength(1);
    expect(harness.watchers[0].watchedPath).toBe("/fake/project");
  });

  test("fs.watch failure logs at debug and does not throw", () => {
    const harness = createFakeWatch();
    harness.failPaths.add(userGlobalRoot.path);
    const debugCalls: unknown[][] = [];
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: { debug: (...args: unknown[]) => debugCalls.push(args) },
    });
    expect(() => watcher.setRoots([userGlobalRoot])).not.toThrow();
    expect(debugCalls.length).toBeGreaterThan(0);
  });

  test("watcher 'error' event closes the watcher and degrades silently", () => {
    const harness = createFakeWatch();
    using watcher = new ExtensionRootWatcher({
      onChange: noOp,
      watchFn: harness.watchFn,
      log: silentLog,
    });
    watcher.setRoots([userGlobalRoot]);
    expect(() => harness.watchers[0].emitError(new Error("boom"))).not.toThrow();
    expect(harness.watchers[0].closed).toBe(true);
  });
});

describe("ExtensionRootWatcher — real fs integration", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(
      os.tmpdir(),
      `mux-root-watcher-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  });

  test("real package.json change triggers a debounced reload", async () => {
    let calls = 0;
    const watcher = new ExtensionRootWatcher({
      onChange: () => {
        calls += 1;
      },
      debounceMs: 30,
      log: silentLog,
    });
    const root: ExtensionRootDescriptor = {
      rootId: "real-user-global",
      kind: "user-global",
      path: tempDir,
    };
    watcher.setRoots([root]);

    await writeFile(path.join(tempDir, "package.json"), '{"name":"r","version":"0.0.0"}');
    await writeFile(path.join(tempDir, "package.json"), '{"name":"r","version":"0.0.1"}');

    await new Promise((r) => setTimeout(r, 200));
    watcher.close();
    expect(calls).toBeGreaterThanOrEqual(1);
  });
});
