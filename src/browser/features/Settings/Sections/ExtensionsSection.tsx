import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { z } from "zod";

import { Button } from "@/browser/components/Button/Button";
import { useAPI } from "@/browser/contexts/API";
import { useCopyToClipboard } from "@/browser/hooks/useCopyToClipboard";
import { isDesktopMode } from "@/browser/hooks/useDesktopTitlebar";
import type * as extensionRegistrySchemas from "@/common/orpc/schemas/extensionRegistry";

type RegistrySnapshot = z.infer<typeof extensionRegistrySchemas.RegistrySnapshotSchema>;
type RootDiscoveryResult = z.infer<typeof extensionRegistrySchemas.RootDiscoveryResultSchema>;
type RootKind = z.infer<typeof extensionRegistrySchemas.RootKindSchema>;

const ROOT_DISPLAY_ORDER: readonly RootKind[] = ["bundled", "user-global", "project-local"];

const ROOT_LABELS: Record<RootKind, string> = {
  bundled: "Bundled",
  "user-global": "User-global",
  "project-local": "Project-local",
};

interface AggregateCounts {
  errors: number;
  warnings: number;
}

function aggregateDiagnostics(snapshot: RegistrySnapshot | null): AggregateCounts {
  if (!snapshot) return { errors: 0, warnings: 0 };

  let errors = 0;
  let warnings = 0;

  const tally = (severity: string) => {
    if (severity === "error") errors++;
    else if (severity === "warn") warnings++;
  };

  for (const root of snapshot.roots) {
    for (const d of root.diagnostics) tally(d.severity);
    for (const ext of root.extensions) {
      for (const d of ext.diagnostics) tally(d.severity);
    }
  }
  for (const d of snapshot.resolverDiagnostics) tally(d.severity);

  return { errors, warnings };
}

function describePlatformState(snapshot: RegistrySnapshot | null): string {
  if (!snapshot) return "Loading…";

  const states = snapshot.roots.map((r) => r.state);
  if (states.some((s) => s === "running" || s === "pending")) return "Discovering…";
  if (states.some((s) => s === "failed")) return "Discovery completed with failures";
  if (states.length === 0) return "No extension roots configured";
  return "Ready";
}

function findRoot(snapshot: RegistrySnapshot | null, kind: RootKind): RootDiscoveryResult | null {
  if (!snapshot) return null;
  return snapshot.roots.find((r) => r.kind === kind) ?? null;
}

function hasPendingPermissionDrift(snapshot: RegistrySnapshot | null): boolean {
  if (!snapshot) return false;
  for (const result of Object.values(snapshot.permissions)) {
    if (!result) continue;
    if (result.driftStatus !== null && result.driftStatus !== "fresh") return true;
    if (result.pendingNew.length > 0) return true;
  }
  return false;
}

interface ExtensionRowProps {
  extension: RootDiscoveryResult["extensions"][number];
  inspectionOnly: boolean;
}

const ExtensionRow: React.FC<ExtensionRowProps> = ({ extension, inspectionOnly }) => {
  const errorCount = extension.diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = extension.diagnostics.filter((d) => d.severity === "warn").length;
  const displayName = extension.manifest.displayName ?? extension.manifest.id;

  return (
    <div className="border-border-medium bg-background-secondary rounded-md border px-3 py-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-foreground text-sm font-medium">{displayName}</span>
            <span className="text-muted font-mono text-xs">{extension.packageVersion}</span>
            {inspectionOnly && (
              <span className="bg-background-tertiary text-muted rounded px-1.5 py-0.5 text-[10px] tracking-wide uppercase">
                Inspection only
              </span>
            )}
          </div>
          <p className="text-muted mt-0.5 font-mono text-xs break-all">{extension.manifest.id}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs">
          {errorCount > 0 && (
            <span className="text-destructive flex items-center gap-1">
              <XCircle className="h-3 w-3" />
              {errorCount}
            </span>
          )}
          {warningCount > 0 && (
            <span className="text-warning flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" />
              {warningCount}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

interface RootSubsectionProps {
  kind: RootKind;
  root: RootDiscoveryResult | null;
  isInitializing: boolean;
  onReload: (rootId?: string) => void;
  onInitializeUserRoot: () => void;
  onTrustRoot: (rootId: string) => void;
}

const RootSubsection: React.FC<RootSubsectionProps> = ({
  kind,
  root,
  isInitializing,
  onReload,
  onInitializeUserRoot,
  onTrustRoot,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  // Project-local: missing dir → hide subsection entirely.
  if (kind === "project-local" && !root?.rootExists) {
    return null;
  }

  const label = ROOT_LABELS[kind];
  const extensions = root?.extensions ?? [];
  const rootUntrusted = root != null && kind === "project-local" && !root.trusted;
  const inspectionOnly = rootUntrusted;

  return (
    <div className="border-border-light overflow-hidden rounded-md border">
      <div className="bg-background-secondary flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="text-foreground hover:text-accent flex items-center gap-1 text-sm font-medium"
          aria-expanded={!collapsed}
          aria-controls={`extensions-root-${kind}`}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
          <span>{label}</span>
          <span className="text-muted text-xs font-normal">
            ({extensions.length} {extensions.length === 1 ? "extension" : "extensions"})
          </span>
        </button>
        {root && rootUntrusted && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onTrustRoot(root.rootId)}
            aria-label="Trust this root"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Trust this root
          </Button>
        )}
      </div>

      {!collapsed && (
        <div id={`extensions-root-${kind}`} className="space-y-2 px-3 py-3">
          {root?.path && (
            <p className="text-muted font-mono text-xs break-all">{root.path}</p>
          )}

          <RootEmptyState
            kind={kind}
            root={root}
            isInitializing={isInitializing}
            onInitializeUserRoot={onInitializeUserRoot}
            onReload={onReload}
          />

          {extensions.length > 0 && (
            <div className="space-y-2">
              {rootUntrusted && (
                <p className="text-muted text-xs">
                  Project-local root is untrusted. Cards are shown in inspection-only mode.
                </p>
              )}
              {extensions.map((ext) => (
                <ExtensionRow
                  key={`${ext.rootId}:${ext.extensionId}`}
                  extension={ext}
                  inspectionOnly={inspectionOnly}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface RootEmptyStateProps {
  kind: RootKind;
  root: RootDiscoveryResult | null;
  isInitializing: boolean;
  onReload: (rootId?: string) => void;
  onInitializeUserRoot: () => void;
}

const RootEmptyState: React.FC<RootEmptyStateProps> = ({
  kind,
  root,
  isInitializing,
  onReload,
  onInitializeUserRoot,
}) => {
  if (!root) return null;
  if (root.extensions.length > 0) return null;

  if (kind === "bundled") {
    // Spec: bundled is never empty in v1; but if it appears empty (e.g. dev-server
    // before assembly), fall through and avoid surfacing a confusing CTA.
    return (
      <p className="text-muted text-xs">
        No bundled extensions detected. The packaged app should always include at least one.
      </p>
    );
  }

  if (kind === "user-global") {
    if (!root.rootExists) {
      return (
        <div className="space-y-2">
          <p className="text-muted text-xs">
            No user-global Extensions root has been initialized yet. Mux can create the directory
            so you can drop Extension packages into it; this only sets up the folder and never
            grants any permissions.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={onInitializeUserRoot}
            disabled={isInitializing}
            aria-label="Initialize User Extensions Root"
          >
            {isInitializing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Initialize User Extensions Root
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <p className="text-muted text-xs">
          User-global root is initialized but contains no Extensions. Drop a package into it via
          the CLI:
        </p>
        <pre className="bg-background-tertiary text-foreground overflow-x-auto rounded px-2 py-1 font-mono text-xs">
          {`cp -R <ext-package> ${root.path}/`}
        </pre>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onReload(root.rootId)}
          aria-label="Reload user-global extensions root"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Reload
        </Button>
      </div>
    );
  }

  // project-local: present + project untrusted (root.trusted === false at the root level
  // is shown via the header trust button; an empty project-local root just shows a hint).
  if (kind === "project-local") {
    if (!root.trusted) {
      return (
        <div className="border-warning/30 bg-warning/10 text-warning rounded-md border px-3 py-2 text-xs">
          <p>
            This project&apos;s local Extensions root has not been trusted. Trust the project (or
            this root) to allow Mux to discover Extensions from{" "}
            <code className="font-mono">.mux/extensions</code>.
          </p>
        </div>
      );
    }
    return (
      <p className="text-muted text-xs">
        Project-local root is trusted but contains no Extensions yet.
      </p>
    );
  }

  return null;
};

export const ExtensionsSection: React.FC = () => {
  const { api } = useAPI();
  const desktop = isDesktopMode();
  const { copied, copyToClipboard } = useCopyToClipboard();
  const [snapshot, setSnapshot] = useState<RegistrySnapshot | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      const next = await api.extensions.list();
      setSnapshot(next ?? null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to load extensions");
    }
  }, [api]);

  useEffect(() => {
    if (!api) return;
    const abort = new AbortController();
    void refresh();
    (async () => {
      try {
        const iter = await api.extensions.onChanged(undefined, { signal: abort.signal });
        for await (const _ of iter) {
          if (abort.signal.aborted) break;
          void refresh();
        }
      } catch {
        // Expected on unmount.
      }
    })();
    return () => abort.abort();
  }, [api, refresh]);

  const handleReload = useCallback(
    async (rootId?: string) => {
      if (!api) return;
      setIsReloading(true);
      setActionError(null);
      try {
        await api.extensions.reload(rootId ? { rootId } : {});
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Failed to reload extensions");
      } finally {
        setIsReloading(false);
      }
    },
    [api]
  );

  const handleInitializeUserRoot = useCallback(async () => {
    if (!api) return;
    setIsInitializing(true);
    setActionError(null);
    // Reload triggers discovery to materialize the user-global root state. A
    // dedicated initialize IPC may replace this in a later story; the UI
    // surface stays the same either way.
    try {
      await api.extensions.reload({});
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to initialize user extensions root"
      );
    } finally {
      setIsInitializing(false);
    }
  }, [api]);

  const handleTrustRoot = useCallback(
    async (rootId: string) => {
      if (!api) return;
      setActionError(null);
      try {
        await api.extensions.trustRoot({ rootId });
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Failed to trust extension root");
      }
    },
    [api]
  );

  const aggregate = useMemo(() => aggregateDiagnostics(snapshot), [snapshot]);
  const platformState = describePlatformState(snapshot);
  const driftPending = useMemo(() => hasPendingPermissionDrift(snapshot), [snapshot]);

  const userGlobalRoot = findRoot(snapshot, "user-global");
  const userRootMissing = userGlobalRoot != null && !userGlobalRoot.rootExists;

  // Resolve the root path the action row's "Show / Copy" button targets.
  // Prefer user-global; fall back to bundled then project-local.
  const primaryRootPath =
    userGlobalRoot?.path ??
    findRoot(snapshot, "bundled")?.path ??
    findRoot(snapshot, "project-local")?.path ??
    "";

  return (
    <div className="space-y-6">
      {/* Header: platform-state line + aggregate counts (errors + warnings only). */}
      <div className="space-y-2">
        <h2 className="text-foreground text-base font-semibold">Extensions</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="text-muted">
            Platform state: <span className="text-foreground">{platformState}</span>
          </span>
          <span className="text-destructive flex items-center gap-1">
            <XCircle className="h-3 w-3" />
            {aggregate.errors} {aggregate.errors === 1 ? "error" : "errors"}
          </span>
          <span className="text-warning flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            {aggregate.warnings} {aggregate.warnings === 1 ? "warning" : "warnings"}
          </span>
        </div>
      </div>

      {/* Action row */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleReload()}
          disabled={isReloading || !api}
          aria-label="Reload Extensions"
        >
          {isReloading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Reload Extensions
        </Button>

        {userRootMissing && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleInitializeUserRoot()}
            disabled={isInitializing || !api}
            aria-label="Initialize User Extensions Root"
          >
            {isInitializing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Initialize User Extensions Root
          </Button>
        )}

        <Button
          variant="outline"
          size="sm"
          onClick={() => void copyToClipboard(primaryRootPath)}
          disabled={!primaryRootPath}
          aria-label={
            desktop
              ? "Show Extensions Root in File Manager"
              : "Copy Extensions Root Path"
          }
        >
          {desktop ? (
            <FolderOpen className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {desktop
            ? copied
              ? "Path copied"
              : "Show Extensions Root in File Manager"
            : copied
              ? "Path copied"
              : "Copy Extensions Root Path"}
        </Button>

        {driftPending && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              // Drift review surfaces inside the per-extension cards rendered below;
              // for now, scrolling to the top of the section is enough — US-022 will
              // wire a dedicated review affordance once cards exist.
              const el = document.getElementById("extensions-roots-list");
              el?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            aria-label="Review Pending Extension Permissions"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Review Pending Extension Permissions
          </Button>
        )}
      </div>

      {actionError && (
        <div className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-md px-3 py-2 text-xs">
          <XCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 break-words">{actionError}</span>
        </div>
      )}

      {/* Roots in fixed order: Bundled → User-global → Project-local */}
      <div id="extensions-roots-list" className="space-y-3">
        {ROOT_DISPLAY_ORDER.map((kind) => (
          <RootSubsection
            key={kind}
            kind={kind}
            root={findRoot(snapshot, kind)}
            isInitializing={isInitializing}
            onReload={(rootId) => void handleReload(rootId)}
            onInitializeUserRoot={() => void handleInitializeUserRoot()}
            onTrustRoot={(rootId) => void handleTrustRoot(rootId)}
          />
        ))}
      </div>
    </div>
  );
};
