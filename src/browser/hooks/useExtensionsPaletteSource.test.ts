import "../../../tests/ui/dom";

import { describe, expect, mock, test } from "bun:test";
import type { z } from "zod";

import type * as extensionRegistrySchemas from "@/common/orpc/schemas/extensionRegistry";
import { CommandIds } from "@/browser/utils/commandIds";
import { buildExtensionsPaletteCommands } from "./useExtensionsPaletteSource";

type RegistrySnapshot = z.infer<typeof extensionRegistrySchemas.RegistrySnapshotSchema>;

function makeSnapshot(overrides: Partial<RegistrySnapshot> = {}): RegistrySnapshot {
  return {
    generatedAt: 0,
    roots: [],
    availableContributions: [],
    resolverDiagnostics: [],
    descriptors: [],
    permissions: {},
    staleRecords: [],
    ...overrides,
  };
}

type RootDiscoveryResult = z.infer<typeof extensionRegistrySchemas.RootDiscoveryResultSchema>;

function makeRoot(overrides: Partial<RootDiscoveryResult> = {}): RootDiscoveryResult {
  return {
    rootId: overrides.rootId ?? "root-id",
    kind: overrides.kind ?? "user-global",
    path: overrides.path ?? "/some/path",
    trusted: overrides.trusted ?? true,
    rootExists: overrides.rootExists ?? true,
    state: overrides.state ?? "ready",
    extensions: overrides.extensions ?? [],
    diagnostics: overrides.diagnostics ?? [],
  };
}

const fakeApi = { extensions: {} } as unknown as Parameters<
  typeof buildExtensionsPaletteCommands
>[0]["api"];

function visibleIds(commands: ReturnType<typeof buildExtensionsPaletteCommands>): string[] {
  return commands.filter((c) => !c.visible || c.visible()).map((c) => c.id);
}

describe("buildExtensionsPaletteCommands", () => {
  test("always exposes Open Settings and Reload, regardless of snapshot state", () => {
    const cmds = buildExtensionsPaletteCommands({
      api: null,
      snapshot: null,
      onOpenSettings: () => undefined,
      desktop: true,
    });
    const ids = visibleIds(cmds);
    expect(ids).toContain(CommandIds.extensionsOpenSettings());
    expect(ids).toContain(CommandIds.extensionsReload());
  });

  test("Initialize User Root only visible when user-global root is missing", () => {
    const presentRoots = makeSnapshot({
      roots: [makeRoot({ kind: "user-global", rootExists: true })],
    });
    expect(
      visibleIds(
        buildExtensionsPaletteCommands({
          api: fakeApi,
          snapshot: presentRoots,
          onOpenSettings: () => undefined,
          desktop: true,
        })
      )
    ).not.toContain(CommandIds.extensionsInitializeUserRoot());

    const missing = makeSnapshot({
      roots: [makeRoot({ kind: "user-global", rootExists: false })],
    });
    expect(
      visibleIds(
        buildExtensionsPaletteCommands({
          api: fakeApi,
          snapshot: missing,
          onOpenSettings: () => undefined,
          desktop: true,
        })
      )
    ).toContain(CommandIds.extensionsInitializeUserRoot());
  });

  test("Initialize User Root command calls initializeUserRoot", async () => {
    const initializeUserRoot = mock(() => Promise.resolve());
    const api = {
      extensions: {
        initializeUserRoot,
      },
    } as unknown as Parameters<typeof buildExtensionsPaletteCommands>[0]["api"];
    const missing = makeSnapshot({
      roots: [makeRoot({ kind: "user-global", rootExists: false })],
    });
    const command = buildExtensionsPaletteCommands({
      api,
      snapshot: missing,
      onOpenSettings: () => undefined,
      desktop: true,
    }).find((c) => c.id === CommandIds.extensionsInitializeUserRoot());

    await command?.run();

    expect(initializeUserRoot).toHaveBeenCalled();
  });

  test("Review Pending only visible when at least one extension has drift", () => {
    const noDrift = makeSnapshot({
      permissions: {
        "vendor.demo": {
          effectivePermissions: [],
          pendingNew: [],
          contributions: [],
          driftStatus: "fresh",
          isStale: false,
        },
      },
    });
    expect(
      visibleIds(
        buildExtensionsPaletteCommands({
          api: fakeApi,
          snapshot: noDrift,
          onOpenSettings: () => undefined,
          desktop: true,
        })
      )
    ).not.toContain(CommandIds.extensionsReviewPending());

    const withDrift = makeSnapshot({
      permissions: {
        "vendor.demo": {
          effectivePermissions: [],
          pendingNew: ["secrets.read"],
          contributions: [],
          driftStatus: "permissions-changed",
          isStale: false,
        },
      },
    });
    expect(
      visibleIds(
        buildExtensionsPaletteCommands({
          api: fakeApi,
          snapshot: withDrift,
          onOpenSettings: () => undefined,
          desktop: true,
        })
      )
    ).toContain(CommandIds.extensionsReviewPending());
  });

  test("Show Root path label flips between desktop and dev-server modes", () => {
    const snapshot = makeSnapshot({
      roots: [makeRoot({ kind: "user-global", path: "/u/.mux/extensions" })],
    });
    const desktop = buildExtensionsPaletteCommands({
      api: fakeApi,
      snapshot,
      onOpenSettings: () => undefined,
      desktop: true,
    }).find((c) => c.id === CommandIds.extensionsShowRootPath());
    const browser = buildExtensionsPaletteCommands({
      api: fakeApi,
      snapshot,
      onOpenSettings: () => undefined,
      desktop: false,
    }).find((c) => c.id === CommandIds.extensionsShowRootPath());

    expect(desktop?.title).toBe("Show Extensions Root in File Manager");
    expect(browser?.title).toBe("Copy Extensions Root Path");
  });
});
