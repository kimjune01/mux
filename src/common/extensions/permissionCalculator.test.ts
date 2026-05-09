import { describe, expect, test } from "bun:test";
import {
  calculatePermissions,
  hashRequestedPermissions,
  requiresRegrant,
  type CalculatePermissionsInput,
  type ContributionPermissionRequirement,
  type GrantRecord,
} from "./permissionCalculator";

const DIST_V1 = { name: "@publisher/mux-foo", version: "1.0.0" } as const;
const DIST_V2 = { name: "@publisher/mux-foo", version: "1.1.0" } as const;
const DIST_RENAMED = { name: "@publisher/mux-foo-pro", version: "1.0.0" } as const;

const SKILL_CONTRIB: ContributionPermissionRequirement = {
  type: "skills",
  id: "my-skill",
  registrationPermission: "skill.register",
};

const AGENT_CONTRIB: ContributionPermissionRequirement = {
  type: "agents",
  id: "my-agent",
  registrationPermission: "agent.register",
};

function manifest(overrides: Partial<NonNullable<CalculatePermissionsInput["manifest"]>> = {}) {
  return {
    requestedPermissions: ["skill.register"],
    contributions: [SKILL_CONTRIB],
    distributionIdentity: DIST_V1,
    ...overrides,
  };
}

function grant(overrides: Partial<GrantRecord> = {}): GrantRecord {
  const requestedPermissions = ["skill.register"];
  return {
    grantedPermissions: ["skill.register"],
    approvedDistributionIdentity: DIST_V1,
    requestedPermissionsHash: hashRequestedPermissions(requestedPermissions),
    ...overrides,
  };
}

describe("hashRequestedPermissions", () => {
  test("is order-independent and dedup-stable", () => {
    expect(hashRequestedPermissions(["a", "b", "c"])).toBe(
      hashRequestedPermissions(["c", "b", "a"])
    );
    expect(hashRequestedPermissions(["a", "a", "b"])).toBe(hashRequestedPermissions(["a", "b"]));
  });

  test("differs when the underlying set differs", () => {
    expect(hashRequestedPermissions(["a", "b"])).not.toBe(hashRequestedPermissions(["a", "c"]));
  });
});

describe("calculatePermissions — fresh state", () => {
  test("no Grant Record yields driftStatus 'fresh' and no effective permissions", () => {
    const result = calculatePermissions({ manifest: manifest() });
    expect(result.driftStatus).toBe("fresh");
    expect(result.effectivePermissions).toEqual([]);
    expect(result.pendingNew).toEqual(["skill.register"]);
    expect(result.isStale).toBe(false);
  });

  test("fresh state marks every contribution unavailable with the missing registration perm listed", () => {
    const result = calculatePermissions({ manifest: manifest() });
    expect(result.contributions).toEqual([
      {
        type: "skills",
        id: "my-skill",
        available: false,
        missingPermissions: ["skill.register"],
      },
    ]);
  });
});

describe("calculatePermissions — aligned grant record", () => {
  test("matching Grant Record yields no drift, full effective permissions, available contributions", () => {
    const result = calculatePermissions({ manifest: manifest(), grantRecord: grant() });
    expect(result.driftStatus).toBeNull();
    expect(result.effectivePermissions).toEqual(["skill.register"]);
    expect(result.pendingNew).toEqual([]);
    expect(result.contributions[0]).toMatchObject({ id: "my-skill", available: true });
    expect(result.contributions[0].missingPermissions).toEqual([]);
  });

  test("Effective Permissions are strictly the intersection of requested and granted", () => {
    // Granted superset (e.g. user previously granted operational `network` that
    // the new manifest no longer requests) — effective is the intersection.
    const result = calculatePermissions({
      manifest: manifest({ requestedPermissions: ["skill.register"] }),
      grantRecord: grant({ grantedPermissions: ["skill.register", "network"] }),
    });
    expect(result.effectivePermissions).toEqual(["skill.register"]);
    expect(result.effectivePermissions).not.toContain("network");
  });
});

describe("calculatePermissions — drift transitions", () => {
  test("permissions-changed when a new requested permission is added in the update", () => {
    // Prior grant approved only skill.register; new manifest also wants
    // agent.register (e.g. user added a new agent contribution). The new perm
    // is pendingNew, never auto-granted, and the agent contribution stays
    // unavailable until re-grant.
    const result = calculatePermissions({
      manifest: manifest({
        requestedPermissions: ["skill.register", "agent.register"],
        contributions: [SKILL_CONTRIB, AGENT_CONTRIB],
      }),
      grantRecord: grant(),
    });
    expect(result.driftStatus).toBe("permissions-changed");
    expect(result.pendingNew).toEqual(["agent.register"]);
    expect(result.effectivePermissions).toEqual(["skill.register"]);
    const agent = result.contributions.find((c) => c.id === "my-agent");
    expect(agent?.available).toBe(false);
    expect(agent?.missingPermissions).toEqual(["agent.register"]);
    const skill = result.contributions.find((c) => c.id === "my-skill");
    expect(skill?.available).toBe(true);
  });

  test("version-changed when distribution version differs but name and permissions are unchanged", () => {
    const result = calculatePermissions({
      manifest: manifest({ distributionIdentity: DIST_V2 }),
      grantRecord: grant(),
    });
    expect(result.driftStatus).toBe("version-changed");
    // Existing grants persist across pure version bumps, so the contribution
    // stays available — re-grant is surfaced via card status, not enforcement.
    expect(result.effectivePermissions).toEqual(["skill.register"]);
    expect(result.contributions[0].available).toBe(true);
  });

  test("package-renamed when the distribution name differs from the approved name", () => {
    const result = calculatePermissions({
      manifest: manifest({ distributionIdentity: DIST_RENAMED }),
      grantRecord: grant(),
    });
    expect(result.driftStatus).toBe("package-renamed");
    expect(result.effectivePermissions).toEqual(["skill.register"]);
  });

  test("package-renamed takes precedence over version-changed and permissions-changed", () => {
    const result = calculatePermissions({
      manifest: manifest({
        distributionIdentity: { name: "@other/pkg", version: "9.9.9" },
        requestedPermissions: ["skill.register", "network"],
      }),
      grantRecord: grant(),
    });
    expect(result.driftStatus).toBe("package-renamed");
    expect(result.pendingNew).toEqual(["network"]);
  });

  test("version-changed takes precedence over permissions-changed", () => {
    const result = calculatePermissions({
      manifest: manifest({
        distributionIdentity: DIST_V2,
        requestedPermissions: ["skill.register", "network"],
      }),
      grantRecord: grant(),
    });
    expect(result.driftStatus).toBe("version-changed");
    expect(result.pendingNew).toEqual(["network"]);
  });
});

describe("requiresRegrant", () => {
  test("ignores first-time grants and pure version drift", () => {
    expect(requiresRegrant(calculatePermissions({ manifest: manifest() }))).toBe(false);
    expect(
      requiresRegrant(
        calculatePermissions({
          manifest: manifest({ distributionIdentity: DIST_V2 }),
          grantRecord: grant(),
        })
      )
    ).toBe(false);
  });

  test("requires consent for permission or package identity drift", () => {
    expect(
      requiresRegrant(
        calculatePermissions({
          manifest: manifest({ requestedPermissions: ["skill.register", "network"] }),
          grantRecord: grant(),
        })
      )
    ).toBe(true);
    expect(
      requiresRegrant(
        calculatePermissions({
          manifest: manifest({ distributionIdentity: DIST_RENAMED }),
          grantRecord: grant(),
        })
      )
    ).toBe(true);
  });
});

describe("calculatePermissions — vanished extension", () => {
  test("Grant Record with no current manifest yields isStale and no contributions", () => {
    const result = calculatePermissions({ grantRecord: grant() });
    expect(result.isStale).toBe(true);
    expect(result.contributions).toEqual([]);
    expect(result.effectivePermissions).toEqual([]);
    expect(result.pendingNew).toEqual([]);
    expect(result.driftStatus).toBeNull();
  });
});

describe("calculatePermissions — descriptor-version evolution", () => {
  test("same Extension Identity, same permissions, updated descriptor version reports no drift", () => {
    // Manifest Validator collapses descriptorVersion bumps into the same
    // requested-permission set (registration perms are inferred from
    // contribution *types*, not descriptor versions). Permission Calculator
    // therefore should see no drift across a pure descriptor-version evolution.
    const result = calculatePermissions({
      manifest: manifest({
        // Same contribution type list, same permissions; the per-contribution
        // descriptor version evolution is invisible here.
        requestedPermissions: ["skill.register"],
        contributions: [SKILL_CONTRIB],
      }),
      grantRecord: grant(),
    });
    expect(result.driftStatus).toBeNull();
    expect(result.pendingNew).toEqual([]);
  });
});

describe("calculatePermissions — new contribution type triggers Inferred Registration Permission delta", () => {
  test("adding a new contribution type adds its register permission as pendingNew, not effective", () => {
    // Prior grant covered only skill.register. Manifest now also declares an
    // agent contribution, which the validator inferred as agent.register.
    const result = calculatePermissions({
      manifest: manifest({
        requestedPermissions: ["skill.register", "agent.register"],
        contributions: [SKILL_CONTRIB, AGENT_CONTRIB],
      }),
      grantRecord: grant(),
    });
    expect(result.pendingNew).toContain("agent.register");
    expect(result.effectivePermissions).not.toContain("agent.register");
    const agent = result.contributions.find((c) => c.id === "my-agent");
    expect(agent?.available).toBe(false);
  });
});

describe("calculatePermissions — contribution-level operational permissions", () => {
  test("contribution stays unavailable until BOTH registration and contribution-level operational perms are effective", () => {
    const networkySkill: ContributionPermissionRequirement = {
      ...SKILL_CONTRIB,
      usesPermissions: ["network"],
    };
    const result = calculatePermissions({
      manifest: manifest({
        requestedPermissions: ["skill.register", "network"],
        contributions: [networkySkill],
      }),
      grantRecord: grant({
        grantedPermissions: ["skill.register"],
        requestedPermissionsHash: hashRequestedPermissions(["skill.register", "network"]),
      }),
    });
    // Approved hash matches current request, so no drift — but `network` was
    // never actually granted, so the contribution stays unavailable.
    const skill = result.contributions[0];
    expect(skill.available).toBe(false);
    expect(skill.missingPermissions).toEqual(["network"]);
  });

  test("contribution becomes available once both registration and operational perms are granted", () => {
    const networkySkill: ContributionPermissionRequirement = {
      ...SKILL_CONTRIB,
      usesPermissions: ["network"],
    };
    const requested = ["skill.register", "network"];
    const result = calculatePermissions({
      manifest: manifest({
        requestedPermissions: requested,
        contributions: [networkySkill],
      }),
      grantRecord: grant({
        grantedPermissions: ["skill.register", "network"],
        requestedPermissionsHash: hashRequestedPermissions(requested),
      }),
    });
    expect(result.contributions[0].available).toBe(true);
    expect(result.contributions[0].missingPermissions).toEqual([]);
  });
});
