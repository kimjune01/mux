import crypto from "crypto";

export type DriftStatus = "fresh" | "version-changed" | "permissions-changed" | "package-renamed";

export interface DistributionIdentity {
  name: string;
  version: string;
}

export interface GrantRecord {
  grantedPermissions: string[];
  approvedDistributionIdentity: DistributionIdentity;
  requestedPermissionsHash: string;
}

export interface ContributionPermissionRequirement {
  type: string;
  id: string;
  registrationPermission: string;
  usesPermissions?: string[];
}

export interface CalculatePermissionsInput {
  manifest?: {
    requestedPermissions: string[];
    contributions: ContributionPermissionRequirement[];
    distributionIdentity: DistributionIdentity;
  };
  grantRecord?: GrantRecord;
}

export interface ContributionAvailability {
  type: string;
  id: string;
  available: boolean;
  missingPermissions: string[];
}

export interface CalculatePermissionsResult {
  effectivePermissions: string[];
  pendingNew: string[];
  contributions: ContributionAvailability[];
  driftStatus: DriftStatus | null;
  isStale: boolean;
}

// Order-independent and dedup-stable hash of the requested-permission set, so
// the Grant Record stores a single canonical fingerprint regardless of how the
// manifest happens to order its permissions.
export function hashRequestedPermissions(perms: readonly string[]): string {
  const canonical = Array.from(new Set(perms)).sort().join("\n");
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function intersect(a: readonly string[], b: readonly string[]): string[] {
  const set = new Set(b);
  return Array.from(new Set(a)).filter((p) => set.has(p));
}

function difference(a: readonly string[], b: readonly string[]): string[] {
  const set = new Set(b);
  return Array.from(new Set(a)).filter((p) => !set.has(p));
}

// Drift precedence: package-renamed > version-changed > permissions-changed.
// A package rename is the strongest supply-chain signal, so it shadows lower
// drift categories; an aligned record in every dimension returns null.
function computeDrift(
  current: DistributionIdentity,
  currentRequestedHash: string,
  record: GrantRecord
): DriftStatus | null {
  if (current.name !== record.approvedDistributionIdentity.name) return "package-renamed";
  if (current.version !== record.approvedDistributionIdentity.version) return "version-changed";
  if (currentRequestedHash !== record.requestedPermissionsHash) return "permissions-changed";
  return null;
}

export { requiresRegrant } from "./permissionDrift";

export function calculatePermissions(input: CalculatePermissionsInput): CalculatePermissionsResult {
  const { manifest, grantRecord } = input;

  // Vanished extension: a Grant Record exists but the Extension is no longer
  // present in the current snapshot. Surface as Stale Record per ADR; do not
  // synthesize contributions or drift from a missing manifest.
  if (!manifest) {
    return {
      effectivePermissions: [],
      pendingNew: [],
      contributions: [],
      driftStatus: null,
      isStale: true,
    };
  }

  const requested = manifest.requestedPermissions;
  const granted = grantRecord?.grantedPermissions ?? [];
  const effectiveSet = new Set(intersect(requested, granted));
  const effectivePermissions = Array.from(effectiveSet);

  const pendingNew = difference(requested, granted);

  const contributions: ContributionAvailability[] = manifest.contributions.map((c) => {
    const required = [c.registrationPermission, ...(c.usesPermissions ?? [])];
    const missing = required.filter((p) => !effectiveSet.has(p));
    return {
      type: c.type,
      id: c.id,
      available: missing.length === 0,
      missingPermissions: missing,
    };
  });

  let driftStatus: DriftStatus | null;
  if (!grantRecord) {
    driftStatus = "fresh";
  } else {
    driftStatus = computeDrift(
      manifest.distributionIdentity,
      hashRequestedPermissions(requested),
      grantRecord
    );
  }

  return {
    effectivePermissions,
    pendingNew,
    contributions,
    driftStatus,
    isStale: false,
  };
}
