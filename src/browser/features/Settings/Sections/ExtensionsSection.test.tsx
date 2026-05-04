import "../../../../../tests/ui/dom";

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { ThemeProvider } from "@/browser/contexts/ThemeContext";
import type { z } from "zod";
import { installDom } from "../../../../../tests/ui/dom";
import type * as extensionRegistrySchemas from "@/common/orpc/schemas/extensionRegistry";

type RegistrySnapshot = z.infer<typeof extensionRegistrySchemas.RegistrySnapshotSchema>;
type RootDiscoveryResult = z.infer<typeof extensionRegistrySchemas.RootDiscoveryResultSchema>;

interface MockAPIClient {
  extensions: {
    list: () => Promise<RegistrySnapshot | null>;
    onChanged: (input: undefined, opts: { signal: AbortSignal }) => AsyncIterable<void>;
    reload: (input: { rootId?: string }) => Promise<void>;
    trustRoot: (input: { rootId: string }) => Promise<void>;
  };
}

let mockApi: MockAPIClient;

void mock.module("@/browser/contexts/API", () => ({
  useAPI: () => ({
    api: mockApi,
    status: "connected" as const,
    error: null,
    authenticate: () => undefined,
    retry: () => undefined,
  }),
}));

import { ExtensionsSection } from "./ExtensionsSection";

function neverIterator(): AsyncIterable<void> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<void>>(() => {
          // never resolves
        }),
    }),
  };
}

function makeRoot(overrides: Partial<RootDiscoveryResult>): RootDiscoveryResult {
  return {
    rootId: overrides.rootId ?? "root-id",
    kind: overrides.kind ?? "bundled",
    path: overrides.path ?? "/path/to/root",
    trusted: overrides.trusted ?? true,
    rootExists: overrides.rootExists ?? true,
    state: overrides.state ?? "ready",
    extensions: overrides.extensions ?? [],
    diagnostics: overrides.diagnostics ?? [],
  };
}

function makeSnapshot(roots: RootDiscoveryResult[]): RegistrySnapshot {
  return {
    generatedAt: 0,
    roots,
    availableContributions: [],
    resolverDiagnostics: [],
    descriptors: [],
    permissions: {},
    staleRecords: [],
  };
}

function setApi(snapshot: RegistrySnapshot | null) {
  mockApi = {
    extensions: {
      list: mock(() => Promise.resolve(snapshot)),
      onChanged: mock((_input, _opts) => neverIterator()),
      reload: mock(() => Promise.resolve()),
      trustRoot: mock(() => Promise.resolve()),
    },
  };
}

function renderSection() {
  return render(
    <ThemeProvider forcedTheme="dark">
      <ExtensionsSection />
    </ThemeProvider>
  );
}

describe("ExtensionsSection", () => {
  let cleanupDom: (() => void) | null = null;

  beforeEach(() => {
    cleanupDom = installDom();
  });

  afterEach(() => {
    cleanup();
    mock.restore();
    cleanupDom?.();
    cleanupDom = null;
  });

  test("renders header with platform-state line and aggregate counts", async () => {
    setApi(
      makeSnapshot([
        makeRoot({ rootId: "bundled-root", kind: "bundled", path: "/bundled" }),
        makeRoot({
          rootId: "user-root",
          kind: "user-global",
          path: "/user",
          rootExists: true,
        }),
      ])
    );

    const view = renderSection();

    await waitFor(() => {
      expect(view.getByText(/Platform state:/i)).toBeTruthy();
    });
    expect(view.getByText(/0 errors/i)).toBeTruthy();
    expect(view.getByText(/0 warnings/i)).toBeTruthy();
    expect(view.getByLabelText("Reload Extensions")).toBeTruthy();
  });

  test("user-global root not initialized: surfaces Initialize affordance", async () => {
    setApi(
      makeSnapshot([
        makeRoot({ rootId: "bundled-root", kind: "bundled" }),
        makeRoot({
          rootId: "user-root",
          kind: "user-global",
          path: "/user",
          rootExists: false,
        }),
      ])
    );

    const view = renderSection();

    await waitFor(() => {
      const buttons = view.getAllByLabelText("Initialize User Extensions Root");
      // Both action-row button and inline empty-state button are rendered.
      expect(buttons.length).toBeGreaterThanOrEqual(1);
    });
  });

  test("user-global root initialized but empty: shows CLI line and Reload affordance", async () => {
    setApi(
      makeSnapshot([
        makeRoot({ rootId: "bundled-root", kind: "bundled" }),
        makeRoot({
          rootId: "user-root",
          kind: "user-global",
          path: "/user/extensions",
          rootExists: true,
        }),
      ])
    );

    const view = renderSection();

    await waitFor(() => {
      expect(view.getByText(/cp -R <ext-package> \/user\/extensions\//)).toBeTruthy();
    });
    // Action-row "Reload Extensions" + empty-state "Reload" are both present.
    expect(view.getAllByLabelText(/Reload/i).length).toBeGreaterThanOrEqual(1);
  });

  test("project-local missing dir: subsection hidden entirely", async () => {
    setApi(
      makeSnapshot([
        makeRoot({ rootId: "bundled-root", kind: "bundled" }),
        makeRoot({
          rootId: "user-root",
          kind: "user-global",
          rootExists: true,
        }),
        makeRoot({
          rootId: "project-root",
          kind: "project-local",
          path: "/proj/.mux/extensions",
          rootExists: false,
          trusted: true,
        }),
      ])
    );

    const view = renderSection();

    await waitFor(() => {
      expect(view.getByText(/Bundled/i)).toBeTruthy();
    });
    expect(view.queryByText(/Project-local/i)).toBeNull();
  });

  test("project-local present + root untrusted: shows Trust this root header action", async () => {
    setApi(
      makeSnapshot([
        makeRoot({ rootId: "bundled-root", kind: "bundled" }),
        makeRoot({
          rootId: "user-root",
          kind: "user-global",
          rootExists: true,
        }),
        makeRoot({
          rootId: "project-root",
          kind: "project-local",
          path: "/proj/.mux/extensions",
          rootExists: true,
          trusted: false,
        }),
      ])
    );

    const view = renderSection();

    await waitFor(() => {
      expect(view.getByLabelText("Trust this root")).toBeTruthy();
    });
  });

  test("renders three roots in fixed order: Bundled → User-global → Project-local", async () => {
    setApi(
      makeSnapshot([
        makeRoot({
          rootId: "project-root",
          kind: "project-local",
          rootExists: true,
          trusted: true,
        }),
        makeRoot({
          rootId: "user-root",
          kind: "user-global",
          rootExists: true,
        }),
        makeRoot({ rootId: "bundled-root", kind: "bundled" }),
      ])
    );

    const view = renderSection();

    const bundledHeader = await waitFor(() => view.getByText("Bundled"));
    const userHeader = view.getByText("User-global");
    const projectHeader = view.getByText("Project-local");

    const headers = [bundledHeader, userHeader, projectHeader];
    for (let i = 1; i < headers.length; i++) {
      const prev = headers[i - 1];
      const curr = headers[i];
      // DOCUMENT_POSITION_FOLLOWING (4) means `prev` precedes `curr` in document order.
      const position = prev.compareDocumentPosition(curr);
      expect(position & 4).toBe(4);
    }
  });

  test("aggregates errors and warnings across roots and resolver diagnostics", async () => {
    const snapshot = makeSnapshot([
      makeRoot({
        rootId: "bundled-root",
        kind: "bundled",
        diagnostics: [
          {
            code: "x",
            severity: "error",
            message: "boom",
            occurredAt: 0,
          },
        ],
        extensions: [
          {
            extensionId: "vendor.foo",
            rootId: "bundled-root",
            rootKind: "bundled",
            isCore: false,
            packagePath: "/p",
            packageName: "foo",
            packageVersion: "1.0.0",
            manifest: {
              manifestVersion: 1,
              id: "vendor.foo",
              displayName: undefined,
              description: undefined,
              publisher: undefined,
              homepage: undefined,
              requestedPermissions: [],
              contributions: [],
            },
            contributions: [],
            diagnostics: [
              {
                code: "y",
                severity: "warn",
                message: "minor",
                occurredAt: 0,
              },
            ],
            enabled: true,
            granted: true,
            activated: true,
          },
        ],
      }),
    ]);
    snapshot.resolverDiagnostics = [
      { code: "z", severity: "info", message: "fyi", occurredAt: 0 },
    ];
    setApi(snapshot);

    const view = renderSection();

    await waitFor(() => {
      expect(view.getByText(/1 error\b/i)).toBeTruthy();
    });
    // Spec: info diagnostics never appear in the header. Only error + warn counts.
    expect(view.getByText(/1 warning\b/i)).toBeTruthy();
  });
});
