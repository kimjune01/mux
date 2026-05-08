import * as fsPromises from "fs/promises";
import * as path from "path";

import {
  validateManifest,
  type ExtensionDiagnostic,
  type RootKind,
  type ValidatedContribution,
  type ValidatedManifest,
} from "@/common/extensions/manifestValidator";
import type { GrantRecord } from "@/common/extensions/globalExtensionState";
import { ensureExtensionPathContained } from "@/node/extensions/extensionPathContainment";
import { validateFileSize } from "@/node/services/tools/fileCommon";
import { hasErrorCode } from "@/node/services/tools/skillFileUtils";

export const PER_ROOT_TIMEOUT_MS_DEFAULT = 10_000;
export const PER_FILE_TIMEOUT_MS_DEFAULT = 5_000;

export type RootDiscoveryState = "pending" | "running" | "ready" | "failed";

export interface ExtensionRootDescriptor {
  /** Stable id used by the IPC layer; for project-local roots embeds the project path. */
  rootId: string;
  kind: RootKind;
  /** Absolute filesystem path to the Extension Root. */
  path: string;
  /** Bundled-only: marks Core Extensions whose contributions cannot be shadowed. */
  isCore?: boolean;
  /** Project-local-only: trust gate. Bundled and user-global roots are treated as trusted. */
  trusted?: boolean;
}

export interface DiscoveryStateLookupContext {
  rootId: string;
  rootKind: RootKind;
  extensionId: string;
  isBundled: boolean;
}

export interface DiscoveryStateLookup {
  /**
   * Returns whether the Extension is enabled. Discovery defaults to bundled=true,
   * non-bundled=false when no lookup is supplied.
   */
  isEnabled?: (ctx: DiscoveryStateLookupContext) => boolean;
  /**
   * Returns the persisted Grant Record for an Extension, if any. Discovery uses
   * presence-of-record as a precondition for Activation Discovery; the
   * Permission Calculator (US-005) is the source of truth for Effective
   * Permissions and is wired in by US-013.
   */
  getGrantRecord?: (ctx: DiscoveryStateLookupContext) => GrantRecord | undefined;
}

export interface DiscoveredContribution {
  type: string;
  id: string;
  index: number;
  /** Package-relative path for body-bearing types (skills, agents). */
  bodyPath?: string;
  /** Contained, symlink-checked absolute path validated during Activation Discovery. */
  bodyRealPath?: string;
  /**
   * True iff Activation Discovery validated this contribution's referenced
   * declarative file (or the type has no referenced files). For pre-activation
   * Extensions (untrusted root, disabled, ungranted), this is `false`.
   */
  activated: boolean;
}

export interface DiscoveredExtension {
  extensionId: string;
  rootId: string;
  rootKind: RootKind;
  isCore: boolean;
  /** Absolute filesystem path of the npm package on disk. */
  packagePath: string;
  packageName: string;
  packageVersion: string;
  manifest: ValidatedManifest;
  contributions: DiscoveredContribution[];
  diagnostics: ExtensionDiagnostic[];
  enabled: boolean;
  /**
   * True when a persisted Grant Record exists. Effective Permission gating is
   * the Permission Calculator's job; Discovery Service only signals whether
   * Activation was eligible to run.
   */
  granted: boolean;
  /**
   * True iff every body-bearing contribution validated its file on disk.
   * Implies `enabled && granted && rootTrusted`.
   */
  activated: boolean;
}

export interface RootDiscoveryResult {
  rootId: string;
  kind: RootKind;
  path: string;
  trusted: boolean;
  /** False when the root directory does not exist on disk. */
  rootExists: boolean;
  state: RootDiscoveryState;
  extensions: DiscoveredExtension[];
  diagnostics: ExtensionDiagnostic[];
}

export interface ExtensionSnapshot {
  generatedAt: number;
  roots: RootDiscoveryResult[];
}

export interface DiscoverExtensionsInput {
  roots: readonly ExtensionRootDescriptor[];
  state?: DiscoveryStateLookup;
  perRootTimeoutMs?: number;
  perFileTimeoutMs?: number;
  /** Override `Date.now()` for deterministic diagnostics. */
  now?: number;
}

const TIMEOUT_SENTINEL = Symbol("discovery.timeout");

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsPromises.stat(p);
    return true;
  } catch (error) {
    if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ENOTDIR")) return false;
    throw error;
  }
}

async function readPackageJson(packagePath: string): Promise<unknown> {
  const text = await fsPromises.readFile(path.join(packagePath, "package.json"), "utf-8");
  return JSON.parse(text) as unknown;
}

async function withTimeout<T>(
  createPromise: () => Promise<T>,
  timeoutMs: number
): Promise<T | typeof TIMEOUT_SENTINEL> {
  // 0 (or negative) is the degenerate-but-useful "always time out" mode used
  // by tests; do not even start the work or it can keep touching cleaned-up
  // fixture roots after the caller has already received a timeout result.
  if (timeoutMs <= 0) return TIMEOUT_SENTINEL;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race<T | typeof TIMEOUT_SENTINEL>([
      createPromise(),
      new Promise<typeof TIMEOUT_SENTINEL>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT_SENTINEL), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPathContained(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative.length === 0 || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

// Resolve a direct dependency name (possibly scoped) to its on-disk package
// path under the root's `node_modules`. Returns `undefined` if not present.
async function resolveDependencyPackagePath(
  rootPath: string,
  depName: string
): Promise<string | undefined> {
  const nodeModulesPath = path.join(rootPath, "node_modules");
  const candidate = path.join(nodeModulesPath, depName);
  if (!isPathContained(nodeModulesPath, candidate)) return undefined;
  if (!(await pathExists(candidate))) return undefined;

  const [rootRealPath, nodeModulesRealPath, candidateRealPath] = await Promise.all([
    fsPromises.realpath(rootPath),
    fsPromises.realpath(nodeModulesPath),
    fsPromises.realpath(candidate),
  ]);
  if (!isPathContained(rootRealPath, nodeModulesRealPath)) return undefined;
  return isPathContained(nodeModulesRealPath, candidateRealPath) ? candidateRealPath : undefined;
}

export async function discoverExtensions(
  input: DiscoverExtensionsInput
): Promise<ExtensionSnapshot> {
  const now = input.now ?? Date.now();
  const perRootTimeoutMs = input.perRootTimeoutMs ?? PER_ROOT_TIMEOUT_MS_DEFAULT;
  const perFileTimeoutMs = input.perFileTimeoutMs ?? PER_FILE_TIMEOUT_MS_DEFAULT;

  const roots = await Promise.all(
    input.roots.map((root) =>
      discoverRoot(root, {
        state: input.state,
        now,
        perRootTimeoutMs,
        perFileTimeoutMs,
      })
    )
  );

  return { generatedAt: now, roots };
}

interface RootContext {
  state?: DiscoveryStateLookup;
  now: number;
  perRootTimeoutMs: number;
  perFileTimeoutMs: number;
}

async function discoverRoot(
  root: ExtensionRootDescriptor,
  ctx: RootContext
): Promise<RootDiscoveryResult> {
  const trusted = root.kind === "project-local" ? root.trusted === true : true;
  const result = (overrides: Partial<RootDiscoveryResult>): RootDiscoveryResult => ({
    rootId: root.rootId,
    kind: root.kind,
    path: root.path,
    trusted,
    rootExists: true,
    state: "ready",
    extensions: [],
    diagnostics: [],
    ...overrides,
  });

  // Phase 1: Existence detection. Cheap; runs unconditionally.
  let rootPathExists: boolean;
  try {
    rootPathExists = await pathExists(root.path);
  } catch (error) {
    return result({
      state: "failed",
      diagnostics: [
        {
          code: "root.access.failed",
          severity: "error",
          message: `Failed to access Extension Root ${root.path}: ${(error as Error).message ?? String(error)}`,
          occurredAt: ctx.now,
        },
      ],
    });
  }
  if (!rootPathExists) {
    return result({ rootExists: false });
  }

  // Pre-trust gate: project-local existence detection only. Discovery must NOT
  // read package.json from an untrusted project-local root.
  if (root.kind === "project-local" && !trusted) {
    return result({});
  }

  const raceResult = await withTimeout(
    () => discoverRootInner(root, ctx, result),
    ctx.perRootTimeoutMs
  );

  if (raceResult === TIMEOUT_SENTINEL) {
    return result({
      state: "failed",
      diagnostics: [
        {
          code: "root.discovery.timeout",
          severity: "error",
          message: `Extension Root discovery exceeded the ${ctx.perRootTimeoutMs}ms timeout (${root.kind} ${root.path}).`,
          occurredAt: ctx.now,
        },
      ],
    });
  }

  return raceResult;
}

async function discoverRootInner(
  root: ExtensionRootDescriptor,
  ctx: RootContext,
  result: (overrides: Partial<RootDiscoveryResult>) => RootDiscoveryResult
): Promise<RootDiscoveryResult> {
  let rootPkg: unknown;
  try {
    rootPkg = await readPackageJson(root.path);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) {
      // No `package.json` at the root → treat as empty (no candidates).
      return result({});
    }
    return result({
      state: "failed",
      diagnostics: [
        {
          code: "root.package.invalid",
          severity: "error",
          message: `Failed to read Extension Root package.json: ${(error as Error).message ?? String(error)}`,
          occurredAt: ctx.now,
        },
      ],
    });
  }

  if (!isPlainObject(rootPkg)) {
    return result({
      state: "failed",
      diagnostics: [
        {
          code: "root.package.invalid",
          severity: "error",
          message: "Extension Root package.json is not a JSON object.",
          occurredAt: ctx.now,
        },
      ],
    });
  }

  const directDepNames = isPlainObject(rootPkg.dependencies)
    ? Object.keys(rootPkg.dependencies)
    : [];
  const diagnostics: ExtensionDiagnostic[] = [];
  const extensions: DiscoveredExtension[] = [];
  for (const depName of directDepNames) {
    const candidate = await discoverCandidateExtension(root, depName, ctx);
    diagnostics.push(...candidate.rootDiagnostics);
    if (candidate.extension) extensions.push(candidate.extension);
  }

  return result({ extensions, diagnostics });
}

interface CandidateResult {
  extension?: DiscoveredExtension;
  /** Root-level diagnostics (no extension to attach to: missing dep, unparseable package.json). */
  rootDiagnostics: ExtensionDiagnostic[];
}

async function discoverCandidateExtension(
  root: ExtensionRootDescriptor,
  depName: string,
  ctx: RootContext
): Promise<CandidateResult> {
  const packagePath = await resolveDependencyPackagePath(root.path, depName);
  if (!packagePath) {
    return {
      rootDiagnostics: [
        {
          code: "extension.missing",
          severity: "warn",
          message: `Direct dependency "${depName}" of the ${root.kind} Extension Root could not be located under node_modules.`,
          occurredAt: ctx.now,
        },
      ],
    };
  }

  let pkg: unknown;
  try {
    pkg = await readPackageJson(packagePath);
  } catch (error) {
    return {
      rootDiagnostics: [
        {
          code: "extension.package.invalid",
          severity: "error",
          message: `Failed to read package.json for "${depName}": ${(error as Error).message ?? String(error)}`,
          occurredAt: ctx.now,
        },
      ],
    };
  }

  if (!isPlainObject(pkg)) {
    return {
      rootDiagnostics: [
        {
          code: "extension.package.invalid",
          severity: "error",
          message: `package.json for "${depName}" is not a JSON object.`,
          occurredAt: ctx.now,
        },
      ],
    };
  }

  const validation = validateManifest({
    rawMux: pkg.mux,
    pkg,
    rootKind: root.kind,
    now: ctx.now,
  });
  if (!validation.ok) {
    return { rootDiagnostics: validation.diagnostics };
  }

  const manifest = validation.manifest;
  const packageName = typeof pkg.name === "string" ? pkg.name : depName;
  const packageVersion = typeof pkg.version === "string" ? pkg.version : "0.0.0";

  const contributions: DiscoveredContribution[] =
    manifest.contributions.map(toDiscoveredContribution);

  const isBundled = root.kind === "bundled";
  const stateCtx: DiscoveryStateLookupContext = {
    rootId: root.rootId,
    rootKind: root.kind,
    extensionId: manifest.id,
    isBundled,
  };
  const enabled = ctx.state?.isEnabled?.(stateCtx) ?? isBundled;
  // Bundled Extensions are policy-granted so the Demo Extension activates on a fresh install.
  const granted = isBundled || ctx.state?.getGrantRecord?.(stateCtx) !== undefined;

  // Activation requires a trusted root, enablement, and grants.
  const activationEligible =
    (root.kind === "bundled" || root.kind === "user-global" || root.trusted === true) &&
    enabled &&
    granted;

  const extensionDiagnostics: ExtensionDiagnostic[] = [...validation.diagnostics];
  let activated = false;
  if (activationEligible) {
    let allActivated = true;
    for (let i = 0; i < contributions.length; i++) {
      const activationResult = await activateContribution(
        manifest.id,
        packagePath,
        manifest.contributions[i],
        contributions[i],
        ctx
      );
      contributions[i] = activationResult.contribution;
      if (!activationResult.contribution.activated) allActivated = false;
      extensionDiagnostics.push(...activationResult.diagnostics);
    }
    activated = allActivated;
  }

  return {
    rootDiagnostics: [],
    extension: {
      extensionId: manifest.id,
      rootId: root.rootId,
      rootKind: root.kind,
      isCore: root.isCore === true,
      packagePath,
      packageName,
      packageVersion,
      manifest,
      contributions,
      diagnostics: extensionDiagnostics,
      enabled,
      granted,
      activated,
    },
  };
}

function toDiscoveredContribution(c: ValidatedContribution): DiscoveredContribution {
  const bodyPath = needsBodyFile(c.type)
    ? typeof c.descriptor.body === "string"
      ? c.descriptor.body
      : undefined
    : undefined;
  return {
    type: c.type,
    id: c.id,
    index: c.index,
    bodyPath,
    activated: false,
  };
}

function needsBodyFile(type: string): boolean {
  return type === "skills" || type === "agents";
}

interface ActivationResult {
  contribution: DiscoveredContribution;
  diagnostics: ExtensionDiagnostic[];
}

async function activateContribution(
  extensionId: string,
  packagePath: string,
  validated: ValidatedContribution,
  contribution: DiscoveredContribution,
  ctx: RootContext
): Promise<ActivationResult> {
  const diagnostics: ExtensionDiagnostic[] = [];

  // Descriptor-only types validated at manifest time; nothing more to read.
  if (!needsBodyFile(contribution.type)) {
    return {
      contribution: { ...contribution, activated: true },
      diagnostics,
    };
  }

  const bodyPath = contribution.bodyPath;
  if (!bodyPath) {
    diagnostics.push({
      code: "contribution.body.missing",
      severity: "warn",
      message: `Contribution "${contribution.type}/${contribution.id}" is missing a body path.`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }

  // ensureExtensionPathContained rejects on invalid paths; race the timeout
  // and translate either failure into a contribution-level diagnostic so a
  // single bad body never derails Activation Discovery for siblings.
  const containResult = await withTimeout(
    () =>
      ensureExtensionPathContained(packagePath, bodyPath).then(
        (v) => ({ ok: true as const, value: v }),
        (err: unknown) => ({
          ok: false as const,
          error: err instanceof Error ? err : new Error(String(err)),
        })
      ),
    ctx.perFileTimeoutMs
  );
  if (containResult === TIMEOUT_SENTINEL) {
    diagnostics.push({
      code: "contribution.body.timeout",
      severity: "error",
      message: `Reading body for "${contribution.type}/${contribution.id}" exceeded the ${ctx.perFileTimeoutMs}ms timeout.`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }
  if (!containResult.ok) {
    diagnostics.push({
      code: "contribution.body.invalid",
      severity: "warn",
      message: `Body path for "${contribution.type}/${contribution.id}" is invalid: ${containResult.error.message}`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }

  const statResult = await withTimeout(
    () =>
      fsPromises.stat(containResult.value.realPath).then(
        (v) => ({ ok: true as const, value: v }),
        (err: unknown) => ({
          ok: false as const,
          error: err instanceof Error ? err : new Error(String(err)),
        })
      ),
    ctx.perFileTimeoutMs
  );
  if (statResult === TIMEOUT_SENTINEL) {
    diagnostics.push({
      code: "contribution.body.timeout",
      severity: "error",
      message: `Reading body for "${contribution.type}/${contribution.id}" exceeded the ${ctx.perFileTimeoutMs}ms timeout.`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }
  if (!statResult.ok) {
    diagnostics.push({
      code: "contribution.body.invalid",
      severity: "warn",
      message: `Failed to stat body for "${contribution.type}/${contribution.id}": ${statResult.error.message}`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }
  const sizeValidation = validateFileSize({
    size: statResult.value.size,
    modifiedTime: statResult.value.mtime,
    isDirectory: statResult.value.isDirectory(),
  });
  if (sizeValidation) {
    diagnostics.push({
      code: "contribution.body.invalid",
      severity: "warn",
      message: `Body for "${contribution.type}/${contribution.id}" is invalid: ${sizeValidation.error}`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }

  const readResult = await withTimeout(
    () =>
      fsPromises.readFile(containResult.value.realPath, "utf-8").then(
        (v) => ({ ok: true as const, value: v }),
        (err: unknown) => ({
          ok: false as const,
          error: err instanceof Error ? err : new Error(String(err)),
        })
      ),
    ctx.perFileTimeoutMs
  );
  if (readResult === TIMEOUT_SENTINEL) {
    diagnostics.push({
      code: "contribution.body.timeout",
      severity: "error",
      message: `Reading body for "${contribution.type}/${contribution.id}" exceeded the ${ctx.perFileTimeoutMs}ms timeout.`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }
  if (!readResult.ok) {
    diagnostics.push({
      code: "contribution.body.invalid",
      severity: "warn",
      message: `Failed to read body for "${contribution.type}/${contribution.id}": ${readResult.error.message}`,
      extensionId,
      contributionRef: { type: contribution.type, index: validated.index, id: contribution.id },
      occurredAt: ctx.now,
    });
    return { contribution, diagnostics };
  }

  return {
    contribution: { ...contribution, bodyRealPath: containResult.value.realPath, activated: true },
    diagnostics,
  };
}
