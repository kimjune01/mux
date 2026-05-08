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
        })
      )
    ).toContain(CommandIds.extensionsReviewPending());
  });

  test("root path command copies the primary path", async () => {
    const writeText = mock(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const snapshot = makeSnapshot({
      roots: [makeRoot({ kind: "user-global", path: "/u/.mux/extensions" })],
    });
    const command = buildExtensionsPaletteCommands({
      api: fakeApi,
      snapshot,
      onOpenSettings: () => undefined,
    }).find((c) => c.id === CommandIds.extensionsShowRootPath());

    if (!command) throw new Error("Expected root path command");
    await command.run();

    expect(writeText).toHaveBeenCalledWith("/u/.mux/extensions");
  });
});
