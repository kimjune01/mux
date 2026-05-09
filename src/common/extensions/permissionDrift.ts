import type { CalculatePermissionsResult } from "./permissionCalculator";

export function requiresRegrant(
  permissions: CalculatePermissionsResult | null | undefined
): boolean {
  if (!permissions || permissions.driftStatus === "fresh") return false;
  if (permissions.pendingNew.length > 0) return true;
  return (
    permissions.driftStatus === "permissions-changed" ||
    permissions.driftStatus === "package-renamed"
  );
}
