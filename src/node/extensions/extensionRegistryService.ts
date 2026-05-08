import { EventEmitter } from "events";

import { extensionPermissionKey } from "@/common/extensions/extensionPermissionKey";
import {
  resolveConflicts,
  type AvailableContribution,
  type CandidateContribution,
  type CandidateExtension,
} from "@/common/extensions/conflictResolver";
import type { ExtensionStateRecord, GrantRecord } from "@/common/extensions/globalExtensionState";
import {
  CONTRIBUTION_TYPE_REGISTRATION_PERMISSIONS,
  type ExtensionDiagnostic,
  type RootKind,
} from "@/common/extensions/manifestValidator";
import {
  calculatePermissions,
  hashRequestedPermissions,
  type CalculatePermissionsResult,
  type ContributionPermissionRequirement,
} from "@/common/extensions/permissionCalculator";
import type { NormalizedProjectExtensionState } from "@/common/extensions/projectExtensionState";
import type { NormalizedGlobalExtensionState } from "@/common/extensions/globalExtensionState";
import {
  discoverExtensions,
  type DiscoverExtensionsInput,
  type DiscoveredContribution,
  type DiscoveredExtension,
  type DiscoveryStateLookup,
  type DiscoveryStateLookupContext,
  type ExtensionRootDescriptor,
  type ExtensionSnapshot as DiscoverySnapshot,
  type RootDiscoveryResult,
} from "@/node/extensions/extensionDiscoveryService";
import type { ExtensionSkillSource } from "@/common/extensions/extensionSkillSource";
import type { GlobalExtensionStateService } from "@/node/extensions/globalExtensionStateService";
import type { ProjectExtensionStateService } from "@/node/extensions/projectExtensionStateService";
import { log } from "@/node/services/log";
import type { SnapshotCacheService } from "@/node/extensions/snapshotCacheService";

export type ExtensionScope =
  | { kind: "global"; rootId?: string; rootKind?: Extract<RootKind, "bundled" | "user-global"> }
  | { kind: "project-local"; projectPath: string };

export type UnavailableReason =
  | "untrusted-root"
  | "disabled"
  | "ungranted"
  | "missing-permissions"
  | "pending-regrant"
  | "body-failed"
  | "inspection-only"
  | "conflict";

export interface InspectionDescriptor {
  type: string;
  id: string;
  extensionId: string;
  rootId: string;
  rootKind: RootKind;
  available: boolean;
  unavailableReasons: UnavailableReason[];
  missingPermissions: string[];
}

export interface StaleRecord {
  scope: "global" | "project-local";
  // Set when scope === "project-local".
  projectPath?: string;
  extensionId: string;
  grant: GrantRecord;
  // Synthetic rootId so the IPC layer can target stale records with the same
  // `{ rootId, extensionId }` shape used for live roots. Stale records have no
  // live root; we mint a stable id from scope so the frontend can call
  // `forgetStale({ rootId, extensionId })` without a separate API.
  rootId: string;
}

// Synthetic rootId for global stale records. Live global roots (bundled,
// user-global) have their own rootIds supplied by their producer; this is only
// used for stale records that have no matching live root.
export const STALE_GLOBAL_ROOT_ID = "global";

const PROJECT_LOCAL_ROOT_PREFIX = "project-local:";

export function staleProjectLocalRootId(projectPath: string): string {
  return `${PROJECT_LOCAL_ROOT_PREFIX}${projectPath}`;
}

function projectPathFromProjectLocalRoot(root: ExtensionRootDescriptor): string {
  if (root.rootId.startsWith(PROJECT_LOCAL_ROOT_PREFIX)) {
    return root.rootId.slice(PROJECT_LOCAL_ROOT_PREFIX.length);
  }
  return root.path.replace(/[/\\]\.mux[/\\]extensions$/u, "");
}

export interface RegistrySnapshot {
  generatedAt: number;
  roots: RootDiscoveryResult[];
  // Capability Path output: the resolved, post-conflict, permission-gated
  // contributions. Consumers MUST read this through getContributions() so the
  // Inspection Path's cache fallback never bleeds into capability decisions.
  availableContributions: AvailableContribution[];
  resolverDiagnostics: ExtensionDiagnostic[];
  // Inspection Path payload: per-contribution availability + reasons across
  // every root, even ones the Capability Path filtered out.
  descriptors: InspectionDescriptor[];
  permissions: Record<string, CalculatePermissionsResult>;
  staleRecords: StaleRecord[];
}

export type DiscoverFn = (
  input: DiscoverExtensionsInput
) => DiscoverySnapshot | Promise<DiscoverySnapshot>;

export type RootsFn = () =>
  | readonly ExtensionRootDescriptor[]
  | Promise<readonly ExtensionRootDescriptor[]>;

export type StateFilePathsFn = () => readonly string[] | Promise<readonly string[]>;

export interface ExtensionRegistryOptions {
  /** Enumerates the active Extension Roots for this reload. */
  roots: RootsFn;
  globalState: GlobalExtensionStateService;
  projectState: ProjectExtensionStateService;
  /** Optional Snapshot Cache used for cold-start hydration of the Inspection Path. */
  snapshotCache?: SnapshotCacheService;
  /**
   * Returns the on-disk paths whose fingerprints control snapshot-cache validity.
   * Required when `snapshotCache` is set.
   */
  stateFilePaths?: StateFilePathsFn;
  perRootTimeoutMs?: number;
  perFileTimeoutMs?: number;
  now?: () => number;
  /** Override discovery for tests; defaults to the production `discoverExtensions`. */
  discoverFn?: DiscoverFn;
  /**
   * EXTENSION_PLATFORM kill switch. When this returns `false`, `reload()`
   * short-circuits to an empty snapshot without invoking `discoverFn`, and
   * Capability/Inspection paths surface no contributions. Persisted trust /
   * grant state is left untouched so flipping back to `true` restores the
   * prior state on the next reload. Defaults to always-enabled.
   */
  isEnabled?: () => boolean;
}

interface PreloadedState {
  globalState: NormalizedGlobalExtensionState;
  projectStates: Map<string, NormalizedProjectExtensionState>;
  inspectableProjectRootIds: Set<string>;
  rootIdToProjectPath: Map<string, string>;
  stateDiagnosticsByRootId: Map<string, ExtensionDiagnostic[]>;
  stateLookup: DiscoveryStateLookup;
}

// Owns the live Extension Snapshot. The Capability Path (`getContributions`)
// reads only from `liveSnapshot`, never from any cache; the Inspection Path
// (`getDescriptors`) may fall back to a cached snapshot during cold start so
// the Settings UI can render before the first live discovery completes.
//
// Concurrency:
// - Mutators serialize through `enqueue`; in-process callers see snapshot
//   replacement as a single atomic ref assignment.
// - Across processes, last-writer-wins is delivered by the underlying state
//   services' atomic temp-rename writes; the Registry does not lock.
export class ExtensionRegistry {
  private liveSnapshot: RegistrySnapshot | null = null;
  private cachedSnapshot: RegistrySnapshot | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private readonly emitter = new EventEmitter();

  constructor(private readonly options: ExtensionRegistryOptions) {}

  onChanged(callback: () => void): () => void {
    this.emitter.on("changed", callback);
    return () => {
      this.emitter.off("changed", callback);
    };
  }

  getSnapshot(): RegistrySnapshot | null {
    return this.liveSnapshot;
  }

  getCachedSnapshot(): RegistrySnapshot | null {
    return this.cachedSnapshot;
  }

  // Capability Path: returns post-conflict, permission-gated contributions
  // from the live snapshot only. Returns [] before the first live discovery
  // even if a cached snapshot is available.
  getContributions(type: string): AvailableContribution[] {
    if (!this.liveSnapshot) return [];
    return this.liveSnapshot.availableContributions.filter((c) => c.type === type);
  }

  // Inspection Path: live first; cache fallback during cold start. Includes
  // unavailable contributions with reasons so the Settings UI can explain
  // why a contribution is not active.
  getDescriptors(type: string): InspectionDescriptor[] {
    const snap = this.liveSnapshot ?? this.cachedSnapshot;
    if (!snap) return [];
    return snap.descriptors.filter((d) => d.type === type);
  }

  // Capability Path resolved skill sources: returns absolute body paths plus
  // the metadata `agentSkillsService` needs to surface extension-provided
  // skills in the slash menu. Drops skills whose contribution is unavailable
  // (so the agentSkills service never sees a permission-gated skill) and
  // skills with descriptor shapes that don't satisfy the resolver — keeping
  // the merge into the host skill registry resilient to authoring errors.
  getSkillSources(projectPath?: string): ExtensionSkillSource[] {
    if (!this.liveSnapshot) return [];
    const available = new Set(
      this.liveSnapshot.availableContributions
        .filter((c) => c.type === "skills")
        .map((c) => `${c.rootId}\0${c.extensionId}\0${c.id}`)
    );
    const projectLocalSkillIds = new Set<string>();
    if (projectPath) {
      for (const root of this.liveSnapshot.roots) {
        if (
          root.kind !== "project-local" ||
          projectPathFromProjectLocalRoot(root) !== projectPath
        ) {
          continue;
        }
        for (const ext of root.extensions) {
          if (
            ext.contributions.some(
              (contribution) =>
                contribution.type === "skills" &&
                available.has(`${ext.rootId}\0${ext.extensionId}\0${contribution.id}`)
            )
          ) {
            for (const contribution of ext.contributions) {
              if (
                contribution.type === "skills" &&
                available.has(`${ext.rootId}\0${ext.extensionId}\0${contribution.id}`)
              ) {
                projectLocalSkillIds.add(contribution.id);
              }
            }
          }
        }
      }
    }
    const sources: ExtensionSkillSource[] = [];
    for (const root of this.liveSnapshot.roots) {
      if (root.kind === "project-local" && projectPathFromProjectLocalRoot(root) !== projectPath) {
        continue;
      }
      const rootShadowedByProjectLocal = root.kind !== "project-local";
      for (const ext of root.extensions) {
        for (const contribution of ext.contributions) {
          if (contribution.type !== "skills") continue;
          if (rootShadowedByProjectLocal && projectLocalSkillIds.has(contribution.id)) continue;
          if (!available.has(`${ext.rootId}\0${ext.extensionId}\0${contribution.id}`)) continue;
          if (!contribution.bodyRealPath) continue;
          const manifestContribution = ext.manifest.contributions.find(
            (c) => c.index === contribution.index && c.type === contribution.type
          );
          const descriptor = manifestContribution?.descriptor;
          if (!descriptor) continue;
          const id = typeof descriptor.id === "string" ? descriptor.id : null;
          if (!id) continue;
          const description =
            typeof descriptor.description === "string" ? descriptor.description : "";
          // Authors may set advertise:false to keep a skill invokable but
          // hidden from the advertised slash-menu index, mirroring SKILL.md
          // frontmatter semantics for project / global skills.
          const advertise = typeof descriptor.advertise === "boolean" ? descriptor.advertise : true;
          const displayName =
            typeof descriptor.displayName === "string" ? descriptor.displayName : id;
          sources.push({
            name: id,
            displayName,
            description,
            advertise,
            bodyAbsolutePath: contribution.bodyRealPath,
            extensionId: ext.extensionId,
          });
        }
      }
    }
    return sources;
  }

  getStaleRecords(): StaleRecord[] {
    const snap = this.liveSnapshot ?? this.cachedSnapshot;
    return snap?.staleRecords ?? [];
  }

  // Translate an IPC-supplied `rootId` to an `ExtensionScope`. Looks up the
  // current live snapshot first (so live roots resolve to their kind/path),
  // then falls back to stale records (which carry their own synthetic rootId).
  // Returns `null` when the rootId isn't recognized so callers can throw a
  // meaningful 404-style error.
  resolveScopeByRootId(rootId: string): ExtensionScope | null {
    const live = this.liveSnapshot ?? this.cachedSnapshot;
    const liveRoot = live?.roots.find((r) => r.rootId === rootId);
    if (liveRoot) {
      if (liveRoot.kind === "project-local") {
        return { kind: "project-local", projectPath: projectPathFromProjectLocalRoot(liveRoot) };
      }
      return { kind: "global", rootId: liveRoot.rootId, rootKind: liveRoot.kind };
    }
    const stale = (live?.staleRecords ?? []).find((s) => s.rootId === rootId);
    if (stale) {
      if (stale.scope === "project-local" && stale.projectPath) {
        return { kind: "project-local", projectPath: stale.projectPath };
      }
      return { kind: "global", rootId: stale.rootId };
    }
    return null;
  }

  async loadFromCache(): Promise<void> {
    const cache = this.options.snapshotCache;
    const pathsFn = this.options.stateFilePaths;
    if (!cache || !pathsFn) return;
    const paths = await pathsFn();
    const snap = await cache.read<RegistrySnapshot>(paths);
    if (snap) this.cachedSnapshot = snap;
  }

  async reload(): Promise<void> {
    return this.enqueue(() => this.runReload());
  }

  /**
   * Public API keeps a root-scoped shape for IPC compatibility, but the current
   * implementation performs a full coherent reload so non-target roots don't
   * retain stale enablement/grant state.
   */
  async reloadRoot(rootId: string): Promise<void> {
    return this.enqueue(() => this.runReloadRoot(rootId));
  }

  async trustRoot(projectPath: string): Promise<void> {
    return this.enqueue(async () => {
      await this.options.projectState.setRootTrusted(projectPath, true);
      await this.runReload();
    });
  }

  async untrustRoot(projectPath: string): Promise<void> {
    return this.enqueue(async () => {
      await this.options.projectState.setRootTrusted(projectPath, false);
      await this.runReload();
    });
  }

  async setEnabled(scope: ExtensionScope, extensionId: string, enabled: boolean): Promise<void> {
    return this.enqueue(async () => {
      if (scope.kind === "global" && scope.rootKind === "bundled") {
        await this.runReload();
        return;
      }
      if (scope.kind === "global") {
        await this.options.globalState.setEnabled(extensionId, enabled);
      } else {
        await this.options.projectState.setEnabled(scope.projectPath, extensionId, enabled);
      }
      await this.runReload();
    });
  }

  async setGrant(scope: ExtensionScope, extensionId: string, _grant: GrantRecord): Promise<void> {
    return this.enqueue(async () => {
      // The backend is authoritative for `requestedPermissionsHash`: the
      // frontend can't reproduce the canonical SHA-256 without a Node
      // `crypto` import, and the hash is what drift detection compares
      // against on the next reload. We hash the live manifest's normalized
      // requested-permission set so a future manifest that adds a new
      // permission produces a `permissions-changed` drift, and so the
      // post-grant `driftStatus` reads `fresh` instead of inheriting the
      // empty/wrong value the frontend sent.
      if (!this.liveSnapshot) {
        await this.runReload();
      }
      const liveGrantMaterial = this.lookupLiveGrantMaterial(scope, extensionId);
      if (liveGrantMaterial === undefined) {
        throw new Error(
          `Cannot grant permissions for ${extensionId}: Extension is not installed in the requested scope.`
        );
      }
      const normalized: GrantRecord = {
        grantedPermissions: [...liveGrantMaterial.requestedPermissions],
        approvedDistributionIdentity: liveGrantMaterial.approvedDistributionIdentity,
        requestedPermissionsHash: hashRequestedPermissions(liveGrantMaterial.requestedPermissions),
      };
      if (scope.kind === "global") {
        await this.options.globalState.setGrant(extensionId, normalized);
      } else {
        await this.options.projectState.setGrant(scope.projectPath, extensionId, normalized);
      }
      await this.runReload();
    });
  }

  // Reads the current snapshot to find the live manifest fields for
  // `extensionId`. Grants require a live manifest so callers cannot
  // pre-approve a package that has not been installed/reviewed.
  private lookupLiveGrantMaterial(
    scope: ExtensionScope,
    extensionId: string
  ):
    | {
        requestedPermissions: readonly string[];
        approvedDistributionIdentity: { name: string; version: string };
      }
    | undefined {
    const snapshot = this.liveSnapshot;
    if (!snapshot) return undefined;
    for (const root of snapshot.roots) {
      for (const ext of root.extensions) {
        if (ext.extensionId !== extensionId) continue;
        if (scope.kind === "global") {
          if (ext.rootKind === "project-local") continue;
          if (scope.rootId && ext.rootId !== scope.rootId) continue;
        }
        if (scope.kind === "project-local") {
          if (ext.rootKind !== "project-local") continue;
          if (projectPathFromProjectLocalRoot(root) !== scope.projectPath) continue;
        }
        return {
          requestedPermissions: ext.manifest.requestedPermissions,
          approvedDistributionIdentity: { name: ext.packageName, version: ext.packageVersion },
        };
      }
    }
    return undefined;
  }

  async removeGrant(scope: ExtensionScope, extensionId: string): Promise<void> {
    return this.enqueue(async () => {
      if (scope.kind === "global") {
        await this.options.globalState.removeGrant(extensionId);
      } else {
        await this.options.projectState.removeGrant(scope.projectPath, extensionId);
      }
      await this.runReload();
    });
  }

  async forgetStale(scope: ExtensionScope, extensionId: string): Promise<void> {
    return this.enqueue(async () => {
      if (scope.kind === "global") {
        await this.options.globalState.forget(extensionId);
      } else {
        await this.options.projectState.forget(scope.projectPath, extensionId);
      }
      await this.runReload();
    });
  }

  // Serialize mutations so an in-flight reload doesn't observe a partial
  // snapshot. Failures detach from the queue without poisoning subsequent ops.
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  private async runReload(): Promise<void> {
    const now = this.options.now?.() ?? Date.now();
    if (this.options.isEnabled && !this.options.isEnabled()) {
      this.liveSnapshot = emptySnapshot(now);
      this.emitter.emit("changed");
      return;
    }
    const roots = await this.options.roots();
    const preloaded = await this.preloadState(roots);
    const discover = this.options.discoverFn ?? discoverExtensions;
    const discovery = await discover({
      roots,
      state: preloaded.stateLookup,
      perRootTimeoutMs: this.options.perRootTimeoutMs,
      perFileTimeoutMs: this.options.perFileTimeoutMs,
      now,
    });
    const next = this.composeSnapshot(discovery, now, preloaded);
    this.liveSnapshot = next;
    await this.maybeWriteCache(next);
    this.emitter.emit("changed");
  }

  private async runReloadRoot(_rootId: string): Promise<void> {
    return this.runReload();
  }

  private async preloadState(roots: readonly ExtensionRootDescriptor[]): Promise<PreloadedState> {
    const globalResult = this.options.globalState.load();
    const globalState = globalResult.state;
    const projectStates = new Map<string, NormalizedProjectExtensionState>();
    const inspectableProjectRootIds = new Set<string>();
    const rootIdToProjectPath = new Map<string, string>();
    const stateDiagnosticsByRootId = new Map<string, ExtensionDiagnostic[]>();
    for (const root of roots) {
      if (root.kind !== "user-global") continue;
      stateDiagnosticsByRootId.set(
        root.rootId,
        globalResult.diagnostics.map((diagnostic) => ({ ...diagnostic, rootId: root.rootId }))
      );
    }
    for (const root of roots) {
      if (root.kind !== "project-local") continue;
      if (root.trusted === true) inspectableProjectRootIds.add(root.rootId);
      const projectPath = projectPathFromProjectLocalRoot(root);
      rootIdToProjectPath.set(root.rootId, projectPath);
      if (!projectStates.has(projectPath)) {
        const result = await this.options.projectState.load(projectPath);
        projectStates.set(projectPath, result.state);
        stateDiagnosticsByRootId.set(
          root.rootId,
          result.diagnostics.map((diagnostic) => ({ ...diagnostic, rootId: root.rootId }))
        );
      }
    }

    const recordFor = (ctx: DiscoveryStateLookupContext): ExtensionStateRecord | undefined => {
      if (ctx.rootKind === "project-local") {
        const projectPath = rootIdToProjectPath.get(ctx.rootId);
        if (!projectPath) return undefined;
        return projectStates.get(projectPath)?.extensions[ctx.extensionId];
      }
      if (ctx.rootKind === "bundled") return undefined;
      return globalState.extensions[ctx.extensionId];
    };

    const stateLookup: DiscoveryStateLookup = {
      isEnabled: (ctx) => recordFor(ctx)?.enabled ?? ctx.isBundled,
      getGrantRecord: (ctx) => recordFor(ctx)?.grant,
    };

    return {
      globalState,
      projectStates,
      inspectableProjectRootIds,
      rootIdToProjectPath,
      stateDiagnosticsByRootId,
      stateLookup,
    };
  }

  private composeSnapshot(
    discovery: DiscoverySnapshot,
    now: number,
    preloaded: PreloadedState
  ): RegistrySnapshot {
    const permissions: Record<string, CalculatePermissionsResult> = {};
    const candidates: CandidateExtension[] = [];
    const descriptors: InspectionDescriptor[] = [];
    const liveExtensionKeys = new Set<string>();

    const rootsWithStateDiagnostics = discovery.roots.map((root) => {
      const diagnostics = preloaded.stateDiagnosticsByRootId.get(root.rootId) ?? [];
      if (diagnostics.length === 0) return root;
      return { ...root, diagnostics: [...root.diagnostics, ...diagnostics] };
    });

    for (const root of rootsWithStateDiagnostics) {
      for (const ext of root.extensions) {
        liveExtensionKeys.add(staleRecordKey(root.rootId, root.kind, ext.extensionId));
        const grant = lookupGrant(ext, root.rootId, preloaded);
        const permResult = computePermissions(ext, grant);
        permissions[extensionPermissionKey(ext.rootId, ext.extensionId)] = permResult;

        const isTrusted = root.trusted;
        for (const c of ext.contributions) {
          const reasons = collectUnavailableReasons(ext, c, permResult, isTrusted);
          const permEntry = permResult.contributions.find(
            (pc) => pc.type === c.type && pc.id === c.id
          );
          descriptors.push({
            type: c.type,
            id: c.id,
            extensionId: ext.extensionId,
            rootId: ext.rootId,
            rootKind: ext.rootKind,
            available: reasons.length === 0,
            unavailableReasons: reasons,
            missingPermissions: permEntry?.missingPermissions ?? [],
          });
        }

        const allowed: CandidateContribution[] = [];
        for (const c of ext.contributions) {
          if (!c.activated) continue;
          const permEntry = permResult.contributions.find(
            (pc) => pc.type === c.type && pc.id === c.id
          );
          if (c.type !== "skills") continue;
          if (requiresRegrant(permResult)) continue;
          if (permEntry?.available) allowed.push({ type: c.type, id: c.id });
        }
        if (allowed.length === 0) continue;
        candidates.push({
          extensionId: ext.extensionId,
          rootId: ext.rootId,
          rootKind: ext.rootKind,
          isCore: ext.isCore,
          contributions: allowed,
        });
      }
    }

    const conflict = resolveConflicts({ candidates, now });

    // Annotate descriptors that lost a Conflict Resolver pass with the
    // "conflict" reason so the Settings UI can render the explanation
    // alongside other unavailability reasons.
    const availableContributionKeys = new Set(
      conflict.availableContributions.map((c) =>
        availableContributionKey(c.rootId, c.extensionId, c.type, c.id)
      )
    );
    const conflictByExtension = new Map<string, Set<string>>();
    for (const diag of conflict.diagnostics) {
      if (
        diag.code !== "extension.identity.conflict" &&
        diag.code !== "contribution.identity.conflict"
      ) {
        continue;
      }
      if (!diag.extensionId) continue;
      const key = `${diag.rootId ?? ""}\0${diag.extensionId}`;
      const set = conflictByExtension.get(key) ?? new Set<string>();
      const ref = diag.contributionRef;
      // For extension-identity conflicts, mark every contribution; for
      // contribution-identity conflicts, mark only the referenced one.
      set.add(ref ? `${ref.type}::${ref.id ?? ""}` : "*");
      conflictByExtension.set(key, set);
    }
    for (const d of descriptors) {
      const marks =
        conflictByExtension.get(`${d.rootId}\0${d.extensionId}`) ??
        conflictByExtension.get(`\0${d.extensionId}`);
      if (!marks) continue;
      if (
        (marks.has("*") || marks.has(`${d.type}::${d.id}`)) &&
        !availableContributionKeys.has(
          availableContributionKey(d.rootId, d.extensionId, d.type, d.id)
        )
      ) {
        if (!d.unavailableReasons.includes("conflict")) {
          d.unavailableReasons.push("conflict");
        }
        d.available = false;
      }
    }

    const staleRecords = computeStaleRecords(preloaded, liveExtensionKeys);

    return {
      generatedAt: now,
      roots: rootsWithStateDiagnostics,
      availableContributions: conflict.availableContributions,
      resolverDiagnostics: conflict.diagnostics,
      descriptors,
      permissions,
      staleRecords,
    };
  }

  private async maybeWriteCache(snapshot: RegistrySnapshot): Promise<void> {
    const cache = this.options.snapshotCache;
    const pathsFn = this.options.stateFilePaths;
    if (!cache || !pathsFn) return;
    try {
      const paths = await pathsFn();
      await cache.write(snapshot, paths);
    } catch (error) {
      log.warn("[extensions] Failed to write snapshot cache", { error });
    }
  }
}

function availableContributionKey(
  rootId: string,
  extensionId: string,
  type: string,
  id: string
): string {
  return `${rootId}\0${extensionId}\0${type}\0${id}`;
}

function emptySnapshot(now: number): RegistrySnapshot {
  return {
    generatedAt: now,
    roots: [],
    availableContributions: [],
    resolverDiagnostics: [],
    descriptors: [],
    permissions: {},
    staleRecords: [],
  };
}

function lookupGrant(
  ext: DiscoveredExtension,
  rootId: string,
  preloaded: PreloadedState
): GrantRecord | undefined {
  if (ext.rootKind === "bundled") {
    return undefined;
  }
  if (ext.rootKind === "project-local") {
    const projectPath = preloaded.rootIdToProjectPath.get(rootId);
    if (!projectPath) return undefined;
    return preloaded.projectStates.get(projectPath)?.extensions[ext.extensionId]?.grant;
  }
  return preloaded.globalState.extensions[ext.extensionId]?.grant;
}

// Bundled Extension grants are policy-derived and recomputed on every reload;
// they are never persisted, so distribution-identity drift cannot accrue.
function synthesizePolicyGrant(ext: DiscoveredExtension): GrantRecord {
  return {
    grantedPermissions: [...ext.manifest.requestedPermissions],
    approvedDistributionIdentity: { name: ext.packageName, version: ext.packageVersion },
    requestedPermissionsHash: hashRequestedPermissions(ext.manifest.requestedPermissions),
  };
}

function computePermissions(
  ext: DiscoveredExtension,
  grant: GrantRecord | undefined
): CalculatePermissionsResult {
  const requirements: ContributionPermissionRequirement[] = ext.manifest.contributions.map((c) => ({
    type: c.type,
    id: c.id,
    registrationPermission:
      CONTRIBUTION_TYPE_REGISTRATION_PERMISSIONS[c.type] ?? `${c.type}.register`,
  }));
  const effectiveGrant =
    grant ?? (ext.rootKind === "bundled" ? synthesizePolicyGrant(ext) : undefined);
  return calculatePermissions({
    manifest: {
      requestedPermissions: ext.manifest.requestedPermissions,
      contributions: requirements,
      distributionIdentity: { name: ext.packageName, version: ext.packageVersion },
    },
    grantRecord: effectiveGrant,
  });
}

function requiresRegrant(permissions: CalculatePermissionsResult): boolean {
  if (permissions.driftStatus === "fresh") return false;
  if (permissions.pendingNew.length > 0) return true;
  return (
    permissions.driftStatus === "permissions-changed" ||
    permissions.driftStatus === "package-renamed"
  );
}

function collectUnavailableReasons(
  ext: DiscoveredExtension,
  contribution: DiscoveredContribution,
  permResult: CalculatePermissionsResult,
  rootTrusted: boolean
): UnavailableReason[] {
  const reasons: UnavailableReason[] = [];
  if (!rootTrusted) reasons.push("untrusted-root");
  if (!ext.enabled) reasons.push("disabled");
  if (!ext.granted) reasons.push("ungranted");
  if (contribution.type !== "skills") reasons.push("inspection-only");
  const permEntry = permResult.contributions.find(
    (pc) => pc.type === contribution.type && pc.id === contribution.id
  );
  if (requiresRegrant(permResult)) reasons.push("pending-regrant");
  if (permEntry && !permEntry.available) reasons.push("missing-permissions");
  if (ext.enabled && ext.granted && rootTrusted && !contribution.activated) {
    reasons.push("body-failed");
  }
  return reasons;
}

function staleRecordKey(rootId: string, rootKind: RootKind, extensionId: string): string {
  if (rootKind === "project-local") return `${rootId}\0${extensionId}`;
  if (rootKind === "user-global") return `${STALE_GLOBAL_ROOT_ID}\0${extensionId}`;
  return `bundled\0${extensionId}`;
}

function computeStaleRecords(
  preloaded: PreloadedState,
  liveExtensionKeys: ReadonlySet<string>
): StaleRecord[] {
  const stale: StaleRecord[] = [];
  for (const [extensionId, record] of Object.entries(preloaded.globalState.extensions)) {
    if (
      record.grant &&
      !liveExtensionKeys.has(staleRecordKey(STALE_GLOBAL_ROOT_ID, "user-global", extensionId))
    ) {
      stale.push({
        scope: "global",
        extensionId,
        grant: record.grant,
        rootId: STALE_GLOBAL_ROOT_ID,
      });
    }
  }
  for (const [projectPath, projectState] of preloaded.projectStates) {
    const rootId = staleProjectLocalRootId(projectPath);
    if (!preloaded.inspectableProjectRootIds.has(rootId)) continue;
    for (const [extensionId, record] of Object.entries(projectState.extensions)) {
      if (
        record.grant &&
        !liveExtensionKeys.has(staleRecordKey(rootId, "project-local", extensionId))
      ) {
        stale.push({
          scope: "project-local",
          projectPath,
          extensionId,
          grant: record.grant,
          rootId,
        });
      }
    }
  }
  return stale;
}
