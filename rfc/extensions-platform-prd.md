# PRD — Mux Extension Platform v1

> **Status:** Proposed
> **Companion docs:**
>
> - Domain glossary: `rfc/extensions-platform-context.md`
> - ADR-0001: `docs/adr/0001-permissions-are-requests-not-grants.md`
> - ADR-0002: `docs/adr/0002-stable-v1-excludes-code-execution-surfaces.md`
> - ADR-0003: `docs/adr/0003-extension-identity-vs-distribution-identity.md`
> - ADR-0004: `docs/adr/0004-v1-is-an-additive-platform-with-a-demo-extension-and-experiment-kill-switch.md`
>
> Terminology in **bold** is defined in `rfc/extensions-platform-context.md` and is the canonical name to use in code, comments, UI, docs, and reviews.

---

## Problem Statement

Mux's surface — runtimes, tools, themes, agents, skills, policies, secret providers, panels, layouts — has grown rapidly inside the core codebase. Every new capability lands as monolith code: coupling between unrelated features increases, iteration slows, and users wait for a Mux release whenever they want to extend the app.

Concretely, today:

- A third-party author cannot contribute a new runtime, theme, skill, or tool to a user's Mux without convincing the core team to merge code.
- A user cannot install a domain-specific helper (e.g., a Kubernetes runtime preset, an internal compliance skill, an organization-wide theme) without forking Mux.
- First-party features are wired through the same code paths as everything else, with no clean boundary between "the app" and "a Mux capability." Refactors of unrelated subsystems repeatedly touch unrelated features.
- Customizations that already exist as files (`.mux/agents/`, `.mux/skills/`) have no story for being packaged, signed, versioned, or installed at scale.

Without a platform, every future contribution surface and every modular first-party feature is re-litigated as core code.

## Solution

Ship the **Mux Extension Platform** as a v1 **Pure-additive Release**: the platform itself, validated and instrumented, with one bundled **Platform Demo Extension** to exercise the full discovery and contribution pipeline end-to-end, and a default-on `EXTENSION_PLATFORM` experiment as a global kill switch.

The unit of extensibility is a normal Node-compatible package whose `package.json` carries a `mux` manifest. Mux discovers candidate Extensions from three **Extension Roots** — Bundled, User-global, Project-local — using standard package resolution. A two-step request/grant trust model keeps the boundary between extension-author intent and user-granted authority crisp; an inspection-vs-capability split keeps strict security enforcement compatible with rich diagnostics. v1 ships only the declarative slice of the contribution surface and explicitly defers code-bearing extension execution until a future Host API is designed.

No existing built-in feature is migrated in v1. Every future migration release (themes, layouts, bundled agents/skills, 1Password, runtimes, browser, desktop) follows the **Migration Contract** documented here: identity preservation, fallback safety, snapshot atomicity, and old-data tolerance, gated behind a per-migration default-on `MIGRATION_<FEATURE>` experiment.

The user-visible v1 surface is one Settings section, a small palette set, a single bundled demo Skill, and one debug command. The platform is observable through bounded telemetry that strictly anonymizes third-party Extensions and reveals identifiers only for first-party `mux.*` Extensions.

---

## v1 Contribution Activation Matrix

The platform's **Contribution Support Level** describes whether the host can in principle make a contribution available; **Extension Activation State** describes how far each contribution type travels through the v1 stack. Stable v1 deliberately stops short of integrating Extension-provided contributions into existing built-in surfaces (Themes / Runtimes / Layouts / Command palette) — that integration is the work of later migration releases.

| Contribution type    | Schema-supported (v1 manifest accepts) | Activation-discovered (v1 validates referenced files) | Capability-consumed (v1 built-in surface integrates)                                            | v1 Extension Activation State              |
| -------------------- | -------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Skill                | yes                                    | yes                                                   | **yes** (existing skill discovery merges Extension-provided skills, used by the Demo Extension) | `capability-consumed`                      |
| Agent                | yes                                    | yes                                                   | yes (existing agent discovery merges Extension-provided agents)                                 | `capability-consumed`                      |
| Theme                | yes                                    | yes (token map validated)                             | **no** (theme picker still reads built-in `ThemeMode` only)                                     | `inspection-only`                          |
| Layout               | yes                                    | yes (template validated)                              | **no** (layout slots still user-managed only)                                                   | `inspection-only`                          |
| Runtime Preset       | yes                                    | yes (preset validated)                                | **no** (workspace creation still uses built-in factories only)                                  | `inspection-only`                          |
| Command              | yes                                    | yes (Command Target reference validated)              | **no** (palette still sources only built-in commands in v1)                                     | `inspection-only`                          |
| Runtime Driver       | yes (descriptor only)                  | no (no referenced files)                              | no                                                                                              | `inspection-only` (Provisional Descriptor) |
| Tool                 | yes (descriptor only)                  | no                                                    | no                                                                                              | `inspection-only` (Provisional Descriptor) |
| MCP Server           | yes (descriptor only)                  | no                                                    | no (no auto-import in v1)                                                                       | `inspection-only` (Provisional Descriptor) |
| Panel                | yes (descriptor only)                  | no                                                    | no                                                                                              | `inspection-only` (Provisional Descriptor) |
| Agent Lifecycle Hook | yes (descriptor only)                  | no                                                    | no                                                                                              | `inspection-only` (Provisional Descriptor) |
| Secret Provider      | yes (descriptor only)                  | no                                                    | no                                                                                              | `inspection-only` (Provisional Descriptor) |

Notes:

- **`capability-consumed`** in v1 is restricted to skills and agents because those are the only existing built-in surfaces with merging logic that already accepts external sources. The Demo Extension exercises the skills path end-to-end.
- **Themes / Layouts / Runtime Presets / Commands** are accepted, validated, and inspectable in v1 but no built-in Capability Consumer reads them. Each gets its own future migration release (theme migration, etc.) with its own `MIGRATION_<FEATURE>` experiment per the **Migration Contract**.
- **Provisional Descriptor** types may evolve in breaking ways before reaching `available` Contribution Support Level without bumping descriptor version. Authors targeting these types must accept that schemas may change.
- The **Extensions Settings Section** is the universal Inspection Path surface for every type, including capability-consumed ones.

---

## P0 Acceptance Criteria

A v1 release is acceptable for ship when all of the following are true. Each criterion maps to one or more user stories and to specific Testing Decisions below.

1. **Pure-additive behavior.** With `EXTENSION_PLATFORM` enabled and the Demo Extension present, every built-in feature (theme, runtime, palette, agent, skill, settings sections) behaves identically to the previous Mux release for any user who installs no third-party Extensions.
2. **Demo Extension visible end-to-end.** A fresh-install Mux exposes the `mux-extensions` skill via the existing slash menu and as a card in the **Extensions Settings Section**, with no manual setup.
3. **Kill switch is clean.** Toggling `EXTENSION_PLATFORM` off hides the section, stops discovery, removes the Demo Extension's contributions from the live registry, and preserves all persisted enablement / Grant Records / trust state. Toggling it back on restores all prior state without re-prompting the user.
4. **Identity reservation enforced.** A non-bundled Extension declaring `mux` or `mux.*` as its Extension Identity is rejected by the Manifest Validator with the `extension.identity.reserved` diagnostic and contributes nothing.
5. **Provenance-gated telemetry.** No telemetry event payload from a non-bundled root contains `extensionId`, `contributionId`, package names, project paths, file paths, or requested-permission lists. The allowlist regression test passes.
6. **No `icon` field in v1 manifest.** Manifests declaring `mux.icon` are accepted (as unknown optional fields, with `info` diagnostic) but the value is ignored; inspection UI renders generic icons only.
7. **Capability path independence from cache.** With a stale or invalid Snapshot Cache, capability queries return the same results as with an empty cache: only contributions computed from the live Extension Snapshot. No Capability Consumer reads cached availability.
8. **Pre-trust project-local discovery is existence-only.** For a project with `.mux/extensions/` present but project trust not yet granted, Mux performs existence detection only and does not read `package.json` from the project-local root.
9. **Trust + Enable + Grant separation.** The Consent Shortcut applies all three actions in one confirmation; `Review individually` exposes the granular flow; revoking grants does not disable, and disabling does not revoke.
10. **Drift surfaces passively.** When an installed Extension adds a new requested permission and is reloaded, previously available contributions remain available; the Extension Card shows `Pending re-grant`; no modal is shown.
11. **Root-isolated failure.** With one root failing (timeout, malformed manifest, symlinked Contributed Path), other roots' Extensions remain available.
12. **Stale Records are surfaced, not deleted.** Removing an Extension from disk leaves its Grant Record visible in the section as `Stale (extension not currently installed)` with explicit `Forget` and `Keep` actions.
13. **Pre-release dogfood checklist passes** with screenshot/video evidence captured for every step (per project planning preference).
14. **Release notes deep-link to Settings → Extensions** and to `docs/extensions/authoring.mdx`.

---

## User Stories

The user stories are organized by actor. Each story corresponds to one or more decisions captured in `rfc/extensions-platform-context.md`; see "Implementation Decisions" for the design that satisfies them.

### As an existing Mux user (no third-party Extensions installed)

1. As a Mux user, I want the v1 release to behave identically to v1.0 for every built-in feature, so that the platform itself never destabilizes my existing workflow.
2. As a Mux user, I want a single dedicated **Extensions Settings Section** in the sidebar, so that I can find the platform without hunting through unrelated sections.
3. As a Mux user, I want the section to always be visible (even with no third-party Extensions installed), so that I can find Reload, Init, and Reveal actions in one place.
4. As a Mux user, I want the bundled **Platform Demo Extension** to contribute a `mux-extensions` skill that explains the platform from inside Mux, so that I can learn the model without reading external docs first.
5. As a Mux user, I want to disable the Demo Extension, so that "bundled" does not mean "unconditional."
6. As a Mux user, I want a default-on `EXTENSION_PLATFORM` experiment that, when off, hides the section, skips discovery, and preserves my prior trust/grant state, so that I have one switch to roll back the platform without losing decisions.
7. As a Mux user on macOS, Windows, or Linux desktop, I want a "Show extensions root in file manager" action, so that I can find the directory easily; in dev-server mode I want a "Copy path" alternative.
8. As a Mux user, I want extensions UI to work in both Electron desktop and the dev-server frontend, so that my workflow is consistent.
9. As a Mux user, I never want a modal, toast, or wizard about Extensions on cold start, so that the app does not interrupt me with onboarding.
10. As a Mux user, I want first paint to render before discovery completes, so that cold start is never blocked by Extension scanning.

### As a Mux user installing a third-party Extension into the user-global root

11. As an Extension consumer, I want to run a one-click **Initialize User Extensions Root** action, so that I do not have to manually create `~/.mux/extensions/` and a stub `package.json`.
12. As an Extension consumer, I want documentation that tells me to `cd ~/.mux/extensions && bun add @publisher/foo` and then run **Reload Extensions**, so that installation is a known recipe rather than guesswork.
13. As an Extension consumer, I want **Reload Extensions** in the command palette, so that I can refresh discovery without restarting Mux after a `bun add`.
14. As an Extension consumer, I want the user-global root to be auto-watched for `package.json` and lockfile changes, so that newly installed Extensions appear within seconds.
15. As an Extension consumer, I want the Extensions section to show me each installed Extension's identity, distribution (package name + version), description, requested permissions, and contributions, so that I can review what I installed.
16. As an Extension consumer, I want a per-Extension **Consent Shortcut** that presents requested permissions and contributions and applies trust/enable/grant in one confirmation, so that a casual install is one click.
17. As an Extension consumer, I want a "Review individually" link inside the Consent Shortcut summary, so that I can step through trust/enable/grant separately when I want a more granular review.
18. As an Extension consumer, I never want my third-party Extension's identity, package name, or installation path to be transmitted in telemetry, so that my tooling choices remain private.

### As a project owner managing project-local Extensions

19. As a project owner, I want the **Project-local Extension Root** to be hidden from the Extensions section when `<project>/.mux/extensions/` does not exist, so that the UI does not invite me to add things speculatively.
20. As a project owner, I want existing project trust to permit only **Safe Manifest Inspection** of project-local Extensions, never automatic activation, so that cloning a repo does not silently execute or empower a new capability.
21. As a project owner, I want a separate "Trust this project's extensions" action on the project-local section header, so that **Trusted Extension Root** is a deliberate, scoped decision distinct from project trust.
22. As a project owner, I want the **Consent Shortcut** for project-local Extensions to summarize affected Extensions, requested permissions, and contributions before I confirm, so that I see the consequences in one place.
23. As a project owner, I want a "Review individually" path for project-local Extensions, so that I can trust the root for inspection but enable/grant Extensions one at a time.
24. As a project owner, I want project-local trust and grants to live in a gitignored `<project>/.mux/extensions.local.jsonc`, so that my decisions stay machine-local and do not leak to teammates.
25. As a project owner, I want untrusting the project-local root to tear down its filesystem watcher and stop discovery, so that I can revoke without leftover side effects.
26. As a project owner, I want clones of the same repo on other machines to start untrusted, so that trust is per-(project path, machine) and never inherited from someone else's checkout.

### As an Extension author (third-party)

27. As an Extension author, I want to ship a normal npm-compatible package with a `mux` field in `package.json`, so that I can use standard tooling (`npm pack`, semver, lockfiles, `file:` references) instead of learning a custom packaging format.
28. As an Extension author, I want my package to be a **Candidate Extension** only when listed as a direct `dependencies` entry of an **Extension Root**, so that transitive dependencies of my package never accidentally activate as Extensions.
29. As an Extension author, I want a stable v1 manifest envelope with explicit required fields (`manifestVersion`, `id`, `contributes`) and explicit optional fields, so that I know what I must declare and what I can rely on `package.json` fallbacks for.
30. As an Extension author, I want my **Extension Identity** to be `mux.id` (a dotted reverse-domain string), so that my Extension survives package renames and version bumps while remaining the canonical key for grants and settings.
31. As an Extension author, I want manifest `requestedPermissions` to be requests, not grants, so that users explicitly authorize sensitive capabilities and I cannot self-authorize.
32. As an Extension author, I want **Registration Permissions** (`runtime.register`, `skill.register`, …) to be inferred from my declared contributions, so that I do not duplicate them in `requestedPermissions`.
33. As an Extension author, I want **Operational Permissions** (`network`, `shell.execute`, etc.) to be declared in `requestedPermissions`, with optional contribution-level `usesPermissions` declarations, so that consent UIs can show which contributions need which capabilities.
34. As an Extension author, I want a stable **Contribution Identity** that is globally unique within its contribution type and namespaced by my Extension Identity, so that I can safely reference my contributions from configuration and other contributions.
35. As an Extension author, I want each contribution type to evolve under its own **Descriptor Version**, so that adding a new optional field never forces a `manifestVersion` bump.
36. As an Extension author, I want my **Contributed Paths** to be package-relative, with no internal symlinks, so that my Extension is a self-contained, auditable artifact.
37. As an Extension author, I want a canonical reference implementation (the **Platform Demo Extension** under `packages/mux-extension-platform-demo/`), so that I can copy a working minimal package as a starting point.
38. As an Extension author, I want detailed authoring docs at `docs/extensions/authoring.mdx`, with a quickstart that mirrors the Demo Extension and a complete manifest reference.
39. As an Extension author, I want clear diagnostics with stable codes (e.g., `manifest.requestedPermissions.unknown`, `contribution.path.symlink`, `extension.identity.invalid`), so that I can debug authoring mistakes from the inspection UI without guessing.
40. As an Extension author, I want unknown optional fields in my descriptor to be accepted with an `info` diagnostic, so that I can adopt new optional fields without breaking older Mux hosts.
41. As an Extension author, I want unknown manifest versions to be rejected cleanly (not "degraded silently"), so that hosts that do not support my manifest tell me clearly rather than running a partial subset.

### As a Mux maintainer (first-party developer of bundled Extensions)

42. As a Mux maintainer, I want **Bundled Extension Workspaces** under `packages/<name>/` with their own `package.json`, tests, and (optional) build pipeline, so that bundled Extensions exercise exactly the same authoring path third parties will.
43. As a Mux maintainer, I want explicit Make targets (`bundled-extensions-validate`, `bundled-extensions-build`, `bundled-extensions-assemble`) that wire into `make build`, `make static-check`, `make dev`, and `make test`, so that bundled-Extension behavior is a first-class part of CI rather than ad-hoc scripts.
44. As a Mux maintainer, I want the bundled Extension root to be assembled into the packaged Electron app via `extraResources`, so that bundled Extensions ship with the app artifact rather than being expected on the user's machine.
45. As a Mux maintainer, I want bundled Extensions versioned in lockstep with the Mux app version, so that a Mux release is one coherent unit instead of N independently-versioned packages.
46. As a Mux maintainer, I want some bundled Extensions to be markable as **Core Extensions** that cannot be disabled or have their grants revoked, so that critical first-party capabilities can ride the same platform without becoming user-disableable when they shouldn't be.
47. As a Mux maintainer, I want bundled Extensions to use the same permission model as third-party (with grants supplied by Mux policy rather than user consent), so that the model is uniform and bundled Extensions dogfood the security path.
48. As a Mux maintainer, I want one bundled extension in v1 — the **Platform Demo Extension** — that contributes a single advertised skill named `mux-extensions`, so that the platform is exercised end-to-end and users have an in-app docs entry point without a v1 migration risking regressions.

### As a Mux release manager planning a future migration release

49. As a release manager, I want every built-in→bundled-Extension migration release to satisfy the **Migration Contract**: identity preservation via a published **Migration Identity Map**, deterministic **Migration Fallback** when the contribution is unavailable, snapshot atomicity (no reads from in-flight discovery), and old-data tolerance for persisted user state.
50. As a release manager, I want each migration release to add a default-on `MIGRATION_<FEATURE>` experiment that gates the host-side switch from the built-in path to the contribution path, so that we can roll back individual migrations without disabling the entire platform.
51. As a release manager, I want CI to exercise both states of every `MIGRATION_*` experiment (extension path and fallback path), so that fallbacks do not silently rot.
52. As a release manager, I want migration experiments to soak for at least two minor versions before retirement, so that users who skipped a release still have a safe fallback path.
53. As a release manager, I want migration releases to be planned and signed off independently of the v1 platform release, so that the v1 release is not blocked by migration scheduling.

### As an Extension consumer in an enterprise / Governor-managed environment

54. As an enterprise admin, I want a Governor policy hook to disable `EXTENSION_PLATFORM` globally, so that I can opt my fleet out of third-party Extensions for compliance reasons.
55. As an enterprise admin, I want the Governor disable to behave identically to a per-user disable: section hidden, discovery skipped, persisted state preserved, no contributions active.
56. As an enterprise admin, I want Governor policy file additions to be schema-versioned and forward-compatible, so that older Mux clients ignore unknown fields gracefully.

### As a Mux user observing or recovering from failures

57. As a Mux user, I want a slow or failed root to never block the rest of the platform, so that one bad root does not hide all my other Extensions (Root-isolated Failure).
58. As a Mux user, I want each root to have its own bounded **Root Discovery Attempt** (10s) so that no root hangs Mux indefinitely.
59. As a Mux user, I want Mux to keep showing the previous **Extension Snapshot** until a new coherent snapshot is ready, so that mid-flight discovery never leaks partial state into capability queries.
60. As a Mux user, I want a **Snapshot Cache** that lets cold start render before discovery completes, but never participates in security decisions, so that I get fast first paint without sacrificing the trust/grant model.
61. As a Mux user, I want a per-root retry button when discovery fails, so that I can recover from transient errors without restarting the app.
62. As a Mux user, I want diagnostics with stable codes, fixed severity, and fixed surfacing (header counts errors/warnings, root subsection lists errors/warnings, cards show all severities, logs always receive everything), so that important problems are loud and routine information is quiet.
63. As a Mux user, I want **Extension Identity Conflicts** and **Contribution Identity Conflicts** to be rendered as conflicts (not silent shadowing) with affected Extensions and contributions called out, so that I can resolve them deliberately.
64. As a Mux user, I want corrupted persisted state to self-heal: missing or malformed files act as empty state, never as "trusted" or "all granted." Per-record validation failures drop only the affected record.
65. As a Mux user, I want **Stale Records** (grants for Extensions no longer present) to be visible in inspection UI with explicit Forget or Keep options, so that uninstall + reinstall does not silently delete my prior grants.
66. As a Mux user, I want concurrent Mux instances to converge on a coherent state via last-writer-wins, with no OS-level file locks in v1, so that the cost of running two Mux processes is bounded UI flicker rather than corrupted state.

### As a Mux user reasoning about Extension updates and drift

67. As a Mux user, I want **Passive Drift Surfacing** for Extension updates: previously granted permissions stay effective, newly requested permissions appear as `Pending re-grant` on the card, never as a modal interruption.
68. As a Mux user, I want a "Review pending Extension permissions" command palette entry that appears only when at least one Extension has drift, so that drift is reachable without being noisy when there is none.
69. As a Mux user, I want a clear distinction between "version changed but permissions unchanged" (no re-consent) and "package renamed" / "permissions added" (re-consent required), so that benign updates are friction-free and meaningful changes are explicit.
70. As a Mux user, I want **Grant Records** keyed by Extension Identity but annotated with **Distribution Identity** and a hash of the approved requested-permission set, so that supply-chain drift (rename, downgrade, new permissions) is detectable.

### As a Mux user using the keyboard

71. As a keyboard user, I want every Extensions operation reachable from the command palette, so that I can use the platform without touching the mouse.
72. As a keyboard user, I want section-local shortcuts inside the Extensions Settings Section: `R` reload, `J`/`K` navigate cards, `Enter`/`Space` expand, `E` toggle enable, `G` grant, `T` trust root on the project-local subsection header, `D` show diagnostics, `?` cheat sheet — all routed through the existing `KEYBINDS` system and visible in Settings → Keybinds.
73. As a keyboard user, I want section-local shortcuts to ignore inputs and editable elements (per existing keybind machinery), so that they never collide with text editing.

### As a Mux maintainer triaging bug reports

74. As a maintainer, I want a `bun run debug extensions` command that prints the current **Extension Snapshot** as JSON (with optional `--root <rootId>`), so that I can request structured diagnostic output from users in support tickets.
75. As a maintainer, I want logs filtered by `component: "extensions"` plus structured fields (`rootId`, `extensionId`, `contributionId`, `code`), so that triage flows through existing log filters.
76. As a maintainer, I want the **Extension Diagnostic** model to use stable codes and stable severities, so that runbooks and dogfood checklists can reference exact codes.
77. As a maintainer, I want bounded, aggregate-only telemetry to validate cold-start budgets, discovery success rates, and rollout health without third-party Extension identifiers, so that operational signal does not require privacy review for every new metric.

### As a Mux maintainer adding a new contribution type in a future release

78. As a maintainer, I want the v1 manifest envelope to use a closed-shape `contributes` field that rejects unknown keys, so that adding a new contribution type later is a deliberate decision rather than an accidental schema drift.
79. As a maintainer, I want forward-compatibility for new contribution types to be designed when the first new type lands (not preemptively in v1), so that we do not over-engineer for an unknown future.
80. As a maintainer, I want each contribution type to have its own **Descriptor Version**, so that I can extend a single type without globally bumping `manifestVersion`.

---

## Implementation Decisions

### Module Architecture

This section names the modules to be built and lists the deep modules whose interfaces are the primary stability commitments. No file paths are normative; map names to whatever location matches existing conventions.

**Deep modules (pure-logic or boundary-stable; first targets for unit testing):**

1. **Manifest Validator.** Pure function. Input: raw `package.json#mux` plus the surrounding npm `package.json` plus the discovering `rootKind` (`bundled` | `user-global` | `project-local`). Output: a validated, normalized manifest record (with **Inferred Registration Permissions** materialized) or a list of `Extension Diagnostic` entries. Validates the v1 envelope (`manifestVersion`, `id`, `contributes`), the **Extension Identity** regex, the closed `contributes` shape, and the per-contribution **Descriptor Version**. Enforces the **Reserved Extension Identity Prefix** (`mux` and `mux.*`) by rejecting non-bundled claims with `extension.identity.reserved`. Tolerates additive optional fields with `info` diagnostics; rejects unknown manifest versions with an `error`.

2. **Permission Calculator.** Pure function. Inputs: requested permissions (explicit + inferred), persisted **Grant Record**, contribution-level permission requirements. Outputs: per-extension and per-contribution **Effective Permissions** plus a drift status (`fresh` | `version-changed` | `permissions-changed` | `package-renamed`). No I/O, no side effects.

3. **Contribution Conflict Resolver.** Pure function. Inputs: candidate contributions across all roots, plus precedence rules. Outputs: the list of **Available Contributions** plus typed conflict diagnostics (`Extension Identity Conflict`, `Contribution Identity Conflict`). Encodes the rule that **Core Extension** contributions cannot be shadowed.

4. **Extension Discovery Service.** Boundary-stable around real filesystem I/O. Inputs: a list of **Extension Root** descriptors (kind, path) and the active project context. Output: an **Extension Snapshot** with per-root **Root Discovery State**. Uses the Manifest Validator for each candidate Extension. Performs **Safe Manifest Inspection** by default; **Activation Discovery** (referenced-file validation) runs only for Extensions in trusted, enabled, and granted state. Per-root timeout 10s; per-Extension referenced-file read timeout 5s.

5. **Extension Registry Service.** Owns the current Extension Snapshot. Handles state transitions (Trust root, Untrust root, Enable, Disable, Grant, Revoke, Forget Stale Record), serializes writes, and emits `extensions.onChanged` events. Computes derived views: `getContributions(type)` (the **Capability Path** — reads only from the live Snapshot, never the **Snapshot Cache**) and `getDescriptors(type)` (the **Inspection Path** — may read from the Snapshot Cache during cold start, includes unavailable contributions for explanation). Wraps the Permission Calculator and Conflict Resolver behind these views so consumers do not need to know about either.

**Supporting modules (smaller, glue, infrastructure):**

6. **Global Extension State Store.** Reads and writes the `extensions` block of `~/.mux/config.json`. Atomic versioned writes, schema version `1`. Self-healing on read per the master rule: malformed/unknown-version reads → empty state, never deleted on disk; per-record validation failures drop only the offending record.

7. **Project-local Extension State Store.** Reads and writes `<project>/.mux/extensions.local.jsonc`. Same atomic versioned/self-healing semantics. Ensures the file is gitignored on first write (matching the existing `mcp.local.jsonc` pattern).

8. **Snapshot Cache.** Atomic versioned wrapper around `~/.mux/extension-snapshot.cache.json`. On read: validates `appVersion` and `manifestVersion`, plus the recorded mtimes/hashes of the **Global Extension State** and every relevant **Project-local Extension State** file; any mismatch invalidates silently. Feeds the **Inspection Path** only — the **Capability Path** never reads the cache, so a stale or attacker-influenced cache cannot grant authority. Cold start renders inspection UI from the cache while live discovery runs; capability queries return empty (or built-in-only) until live discovery completes and the Registry Service publishes the next coherent Snapshot.

9. **Root Watcher.** Wraps `fs.watch` (or equivalent) on root manifest and lockfile paths. Debounce window 500ms. Watches user-global root unconditionally; watches project-local root only when the **Trusted Extension Root** flag is true. Bundled root is never watched. Failures degrade silently to Reload-only with a debug log.

10. **Extension Path Containment.** Extension-specific wrapper around existing path containment utilities. Verifies a **Contributed Path** is package-relative, that no segment from package root to target is a symbolic link, and that the resolved real path stays inside the package root. Reuses existing `realpath`-based containment helpers.

11. **Extension IPC Layer.** ORPC routes that wrap the Registry Service. Mutators identify their target with `{ rootId, extensionId }` (never with a vague `scope` parameter), so project-local-vs-user-global ambiguity is impossible. Endpoints: `extensions.list`, `extensions.onChanged` (async iterable), `extensions.reload({ rootId? })`, `extensions.trustRoot({ rootId })`, `extensions.untrustRoot({ rootId })`, `extensions.enable({ rootId, extensionId })`, `extensions.disable({ rootId, extensionId })`, `extensions.grant({ rootId, extensionId })`, `extensions.revoke({ rootId, extensionId })`, `extensions.forgetStale({ rootId, extensionId })`. The `rootId` for project-local roots includes the project path so multi-project hosts disambiguate. Uses the existing IPC type-export conventions.

12. **Extensions Settings Section (UI).** Composed of:
    - Section root (header counts + platform actions).
    - Root subsection (one per `bundled` / `user-global` / `project-local`, with per-root empty states; project-local hidden when the directory is absent).
    - Extension Card (collapsed by default, with a **Must-show Status** pill that always reflects priority states even when collapsed).
    - Consent Shortcut Modal (with the "Review individually" link to the granular flow).
    - Diagnostics list (per-root summary + per-card details).
    - Section-local keyboard shortcut handler.

13. **Extension Telemetry Layer.** Wraps `TelemetryService` with **Provenance-gated Telemetry** allowlist enforcement. Identifying string fields (`extensionId`, `contributionId`) emit only when both gates pass: (a) the value matches the **Reserved Extension Identity Prefix** regex, AND (b) the source `rootKind === "bundled"`. The wrapper rejects any event payload that contains a string field outside the always-allowed aggregate set when either gate fails. All `extensions.*` events go through this wrapper. Defense-in-depth: a regression in the Manifest Validator's reserved-prefix enforcement does not regress the telemetry boundary because the rootKind check still applies.

14. **BundledExtensionRootResolver.** Resolves the bundled extension root path differently in dev vs. packaged modes. In dev (`make dev` / Bun workspaces), points at the in-repo `packages/` directory via the workspace symlinks. In packaged Electron, points at the `extraResources` location relative to the running app. Encapsulates this so the Extension Discovery Service does not branch on environment. Tested in both modes via the e2e smoke and an integration fixture.

### Manifest Contract (v1)

The stable v1 manifest envelope:

```jsonc
{
  "name": "@publisher/mux-foo", // npm package name (Distribution Identity)
  "version": "0.1.0", // npm package version (Distribution Identity)
  "mux": {
    "manifestVersion": 1, // REQUIRED; rejected if unknown to host
    "id": "publisher.foo", // REQUIRED; Extension Identity (dotted reverse-domain)
    "contributes": {
      /* … */
    }, // REQUIRED; closed-shape contribution map
    "displayName": "…", // optional; falls back to package.json#name
    "description": "…", // optional; falls back to package.json#description
    "publisher": "publisher", // optional
    "homepage": "https://…", // optional; falls back to package.json#homepage
    "requestedPermissions": [
      // optional; lists OPERATIONAL permissions only
      "network",
      "shell.execute",
    ],
  },
}
```

- `manifestVersion: 1` is the only value v1 accepts. Unknown values produce an `error`-severity `manifest.version.unsupported` diagnostic and the Extension is treated as invalid (no contributions).
- `id` matches `^[a-z0-9]+(?:\.[a-z0-9][a-z0-9-]*)+$`. The `mux` and `mux.*` prefixes form the **Reserved Extension Identity Prefix** and are valid only for Extensions discovered in the bundled root. The Manifest Validator rejects non-bundled claims with an `error`-severity `extension.identity.reserved` diagnostic; the Extension is invalid and contributes nothing.
- `contributes` is closed. Unknown top-level contribution-type keys produce `error`-severity `manifest.contributes.unknown_key` diagnostics.
- `requestedPermissions` lists only operational permissions. **Registration Permissions** are inferred from `contributes` via the Manifest Validator and merged into the normalized requested-permission set.
- Optional fields fall back to their `package.json` counterparts where applicable; missing values are tolerated and inspection UI handles their absence gracefully.
- `dependsOn`, `conflictsWith`, `replaces`, `activationEvents`, `hostEntryPoints`, and `icon` are NOT part of v1. They are explicitly reserved for future versions when their semantics can be enforced or sanitized. Manifests declaring `icon` are accepted (with an `info`-severity `manifest.unknown_field` diagnostic) but the value is ignored; inspection UI uses generic icons only.

**Per-contribution Descriptor Versions.** Each contribution type has its own `descriptorVersion` (default `1`). Additive optional fields stay at the same version (with `info` diagnostic). For `available` types, breaking changes bump the descriptor version; an unknown descriptor version on a single contribution produces a contribution-level `error`-severity diagnostic without invalidating the rest of the Extension.

**Provisional Descriptors.** Inspection-only contribution types in v1 ship as **Provisional Descriptors**: their schemas may evolve in breaking ways before reaching `available` Contribution Support Level without bumping descriptor version. Authors targeting Provisional Descriptors must accept that schemas may change. The "Provisional Descriptor" column below identifies them.

**v1 contribution support levels** (per `Contribution Support Level`):

| Type                 | Support level in v1      | Provisional Descriptor? | v1 Activation State   | Notes                                                                                                          |
| -------------------- | ------------------------ | ----------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------- |
| Skill                | `available`              | no                      | `capability-consumed` | Demo Extension uses this; merges into existing skill discovery.                                                |
| Agent                | `available`              | no                      | `capability-consumed` | Markdown body inside the package; merges into existing agent discovery.                                        |
| Theme                | `available` (token-only) | no                      | `inspection-only`     | Token map applied through Mux-owned CSS variables. v1 has no Capability Consumer integration.                  |
| Layout               | `available`              | no                      | `inspection-only`     | Importable template descriptor. v1 has no Capability Consumer integration.                                     |
| Runtime Preset       | `available`              | no                      | `inspection-only`     | Resolves to a built-in `RuntimeConfig` plus Preset Source Metadata. v1 has no Capability Consumer integration. |
| Command              | `available`              | no                      | `inspection-only`     | References a Mux-owned **Command Target**. v1 has no Capability Consumer integration.                          |
| Runtime Driver       | `inspectionOnly`         | **yes**                 | `inspection-only`     | Code-bearing; requires Host API.                                                                               |
| Tool                 | `inspectionOnly`         | **yes**                 | `inspection-only`     | Never enters the model's tool set without an executable handler.                                               |
| MCP Server           | `inspectionOnly`         | **yes**                 | `inspection-only`     | Descriptor only; no auto-enable.                                                                               |
| Panel                | `inspectionOnly`         | **yes**                 | `inspection-only`     | Descriptor only; no `view` field in v1.                                                                        |
| Agent Lifecycle Hook | `inspectionOnly`         | **yes**                 | `inspection-only`     | Renamed from "policy" to avoid collision with Governor/tool policy.                                            |
| Secret Provider      | `inspectionOnly`         | **yes**                 | `inspection-only`     | Descriptor only; resolver/picker capability split documented for future.                                       |

**Command Targets (v1 catalog).** Stable, Mux-owned action contracts callable from a Command Contribution. v1 ships a small catalog (e.g., `mux.openSettings(section)`, `mux.openDocs(href)`, `mux.applyTheme(themeId)`, `mux.createWorkspaceFromRuntimePreset(presetId)`). Internal command IDs from `CommandIds` are NOT exposed; the catalog is the stable contract.

### Discovery & Lifecycle

- **Extension Roots** are package-catalog projects with a `package.json`. v1 supports three: bundled (assembled at build time), user-global (`~/.mux/extensions/`), project-local (`<project>/.mux/extensions/`). Only direct `dependencies` of the root's `package.json` are **Candidate Extensions**.
- **Three-phase discovery**:
  - **Existence detection** runs for project-local roots before project trust is granted: only checks whether `.mux/extensions/` exists. Does NOT read `package.json`. Surfaces the project-local subsection in the Extensions Settings Section with the project-trust prerequisite, but no Extension cards.
  - **Safe Manifest Inspection** runs for bundled and user-global roots unconditionally, and for project-local roots once project trust is granted. Reads only package manifests.
  - **Activation Discovery** runs for trusted, enabled, granted Extensions; reads referenced declarative files (skill bodies, agent bodies, theme tokens, layout templates) for validation and surface population.
- **Per-root** timeouts and **Root-isolated Failure**: each root's discovery is bounded (10s); a failed root contributes no Available Contributions but does not affect other roots. The previous Extension Snapshot remains active until the next coherent one is ready.
- **Extension Snapshot** is the registry's single source of truth. Each root carries a `Root Discovery State` (`pending` | `running` | `ready` | `failed`) so the UI can render incrementally while activation atomically swaps to coherent results. The Snapshot is mirrored to the **Snapshot Cache** for cold-start first-paint.
- **Watcher**: user-global root watched unconditionally; project-local root watched only when the extension root is **Trusted Extension Root**. Bundled root is never watched. Lockfiles included; `node_modules` is never recursed into.
- **Extension precedence**: trusted project-local > user-global > bundled, except protected **Core Extension** contributions, which cannot be shadowed. Precedence ranks conflict outcomes; collisions are conflicts (not silent shadowing).

### Permission Model

- Manifest `requestedPermissions` are **Requested Permissions** (operational only). They are author-controlled and never grant authority on their own.
- **Inferred Registration Permissions** are materialized from declared contributions and merged into the normalized requested-permission set during validation.
- **Grant Records** store the **normalized granted permission set** — both Inferred Registration Permissions and Operational Permissions. Enablement alone never grants registration permissions; the Consent Shortcut (or granular Grant action) grants the full normalized set in one transaction. UI groups granted permissions by registration vs operational for display, but persistence stores the full set so that drift detection works uniformly across both classes.
- **Granted Permissions** are produced by user consent (via the Consent Shortcut or the granular flow) for user-global and project-local Extensions, and by Mux/Governor policy for bundled Extensions.
- **Effective Permissions** = requested ∩ granted, computed per Extension and per contribution.
- A **Contribution** becomes an **Available Contribution** only if both its **Registration Permission** (inferred) and any contribution-level **Operational Permission** requirements (declared in the contribution's `usesPermissions`) are Effective.
- **Drift detection**: a Grant Record stores the approved Distribution Identity and a hash of the approved requested-permission set (registration + operational). New requested permissions in an update — whether new operational permissions OR new registration permissions implied by a new contribution type — are recorded as `pendingNew`; package renames or downgrades surface the `package-renamed` / `version-downgrade` drift status. Existing grants persist; new permissions never auto-grant.
- **Passive Drift Surfacing**: drift is reflected in the Extension Card (`Pending re-grant` Must-show Status) and in diagnostics. v1 never modals the user about drift. The "Review pending Extension permissions" palette command appears only when at least one Extension has drift.
- v1 supports only all-or-nothing grants per Extension. Per-permission granular grants are deferred.

### Persistence

- **Global Extension State** lives under an `extensions` block in `~/.mux/config.json` with `schemaVersion: 1`. Stores per-Extension `enabled` and (for non-bundled Extensions) Grant Records.
- **Project-local Extension State** lives in `<project>/.mux/extensions.local.jsonc` with `schemaVersion: 1`. Stores `rootTrusted: boolean` plus per-Extension `enabled` and Grant Records, scoped to that project's extension root. Gitignored on first write.
- All writes are atomic (write-temp-then-rename) and serialized via the existing `editConfig` machinery (or its project-local equivalent).
- The **Snapshot Cache** records the mtime/hash of every contributing **Global Extension State** and **Project-local Extension State** file at write time. Reads compare those values to the live filesystem; any mismatch invalidates the cache silently. This ensures grant or trust changes never persist as a stale Inspection Path render across processes or upgrades.
- **Recovery rules** (master rule with three documented invariants):
  - Missing/malformed file → empty state; never delete the file.
  - Unknown future schema version → treat as empty for runtime decisions; preserve the file so re-upgrade can pick it up.
  - Per-record validation failure → drop only that record, with an `info` diagnostic.
  - Invariant 1: empty state never implies trust.
  - Invariant 2: empty state never implies grants.
  - Invariant 3: malformed bundled state restores default `enabled: true` for bundled Extensions (especially Core Extensions); no Grant Records to worry about.
- **Stale Records** (persisted state for an Extension no longer present in the live Snapshot) are surfaced in the UI with explicit Forget / Keep options. Never auto-deleted.
- **Concurrent processes**: last-writer-wins via atomic temp-rename. No OS-level file locking in v1.

### Trust & Consent UX

- **Project-local Consent Primitives** are the three actions: Trust Root, Enable Extension, Grant Permissions. They compose into the **Consent Shortcut**, a single confirmation that performs all three after summarizing consequences.
- The Consent Shortcut is the primary action. A **Review individually** link inside the shortcut summary switches the section into the granular flow with per-card Enable and Grant controls.
- **Trust this root** lives on the project-local subsection header — never on individual Extension Cards — so users do not infer per-Extension root trust.
- Destructive actions (Disable, Revoke grants, Untrust root) require explicit confirmation dialogs that list consequences.

### UX Specification (Extensions Settings Section)

**Location.** Single dedicated `Extensions` settings section in the existing settings sidebar. Always visible.

**Layout (top to bottom):**

1. Header with platform-state line and aggregate counts (errors + warnings only; `info` diagnostics never appear in the header).
2. Action row: `Reload Extensions`, `Initialize User Extensions Root` (when not initialized), `Show Extensions Root in File Manager` (desktop) / `Copy Extensions Root Path` (server mode), `Review Pending Extension Permissions` (when drift exists).
3. Roots, in this order: Bundled, User-global, Project-local. Each is collapsible and has its own empty state.
4. Inside each root: Extension Cards.

**Empty states:**

- Bundled: never empty in v1 (Demo Extension present).
- User-global, not initialized: single card with `Initialize User Extensions Root` button + 2-sentence explanation.
- User-global, initialized but no deps: empty list + how-to (CLI line + `Reload Extensions`).
- Project-local, no `.mux/extensions/`: subsection hidden entirely.
- Project-local, present but project not trusted: single card explaining that project trust is required (links to project trust UI).
- Project-local, project trusted but root not trusted: cards in inspection-only mode with `Trust this root` action on the subsection header.

**Extension Card.** Collapsed by default with:

- Display name (or `mux.id`).
- `<package>@<version>` in muted text.
- One-line description (truncated).
- Status pill from **Must-show Status** priority order: `Conflict` > `Pending re-grant` > `Blocked` > `Inspection only` > `Enabled`.
- Chevron to expand.

Expanded view:

- Identity block (Extension ID, Distribution Identity, optional publisher/homepage links).
- Permissions block (Inferred Registration Permissions collapsed with explanation link; Operational Permissions with per-permission state: granted / requested / pending new / revoked).
- Contributions table (type, contribution ID, support level, availability state, conflict notes if any).
- Diagnostics list (if any).
- Action row (Reveal in file manager / Copy path; Reload; Enable/Disable; Grant / Re-grant pending / Revoke). Trust root is not on the card.

**Diagnostics surfacing matrix:**
| Diagnostic kind | Header | Root subsection | Card | Log |
|---|---|---|---|---|
| `RootFailure` | yes (counted) | yes | — | `error` |
| `RootInitMissing` | — | yes | — | `info` |
| `ExtensionInvalid` | yes (counted) | yes | yes | `error` |
| `ContributionInvalid` | — | — | yes | `warn` |
| `IdentityConflict` | yes (counted) | yes | yes | `error` |
| `ContributionConflict` | — | — | yes | `warn` |
| `Drift` | — | — | yes | `info` |
| `SupportLevelInspectionOnly` | — | — | yes (in details) | `info` |

Every diagnostic carries a stable `code`, `severity`, optional `extensionId` / `contributionRef`, optional `suggestedAction`, and `occurredAt`. Diagnostics never leak across snapshots.

**Reactivity.** Settings subscribes to `extensions.onChanged`. The UI renders directly from the current Extension Snapshot. Cold start, reload, and multi-window updates all flow through this single channel.

**Section-local keyboard shortcuts** (registered through existing `KEYBINDS`):

| Key               | Action                                                            |
| ----------------- | ----------------------------------------------------------------- |
| `R`               | Reload Extensions (section-scoped alias)                          |
| `J` / `K`         | Move focus down / up between cards                                |
| `Enter` / `Space` | Expand / collapse focused card                                    |
| `E`               | Toggle Enable on focused Extension                                |
| `G`               | Open Grant requested permissions for focused Extension            |
| `T`               | Trust this root (only on focused project-local subsection header) |
| `D`               | Show diagnostics for focused root or Extension                    |
| `?`               | Open the keybind cheat sheet                                      |

All shortcuts respect the existing editable-element rules and ignore inputs/contenteditable.

**Mobile.** Section-local shortcut hints are hidden on mobile breakpoints.

**Cross-section integration.** None in v1. Themes / Runtimes / Secrets / Layouts sections do not show Extension-contributed entries until later migration releases.

### Command Palette

v1 adds these palette commands under an `Extensions` section:

- `Open Settings: Extensions` (always)
- `Reload Extensions` (always)
- `Initialize User Extensions Root` (only when not initialized)
- `Show Extensions Root in File Manager` (always; replaced by `Copy Extensions Root Path` in dev-server mode)
- `Review Pending Extension Permissions` (only when at least one Extension has drift)

### Build & Rollout

- **Bundled Extension Workspaces** live under `packages/<name>/`. Bun workspaces handle development symlinks. Each bundled Extension is a real package with its own `package.json`, optional `tsconfig.json`, optional `build` script, and explicit `package.json#files`.
- The bundled Extension root in the shipped artifact is generated at build time (not committed). Assembly is **deterministic and offline**: `bundled-extensions-validate` runs Zod schema validation; `bundled-extensions-build` runs each package's `build` (where present); `bundled-extensions-assemble` produces the bundled root by `npm pack`-ing each workspace package and extracting the resulting tarballs into `<build>/extensions/node_modules/`. No `npm install`, `bun install`, or any other package-manager invocation runs during build assembly — there is no network access, no registry resolution, no lockfile reconciliation. The assembled directory is inlined via Electron `extraResources`.
- The **BundledExtensionRootResolver** module abstracts the bundled root location: in dev mode it resolves to in-repo workspace symlinks; in packaged Electron it resolves to the `extraResources` location relative to the running app. The Discovery Service does not branch on environment; it consumes the resolved path.
- **No npm publishing in v1.** Bundled Extensions are inlined into the Mux artifact only. Their `version` is bumped in lockstep with the Mux app version.
- **Platform Demo Extension**: `@coder/mux-extension-platform-demo` under `packages/mux-extension-platform-demo/`. Contributes one advertised skill named `mux-extensions` whose body explains the user-facing platform model. Not a Core Extension — users may disable it.
- **Experiment kill switch**: `EXTENSION_PLATFORM` is added to `EXPERIMENT_IDS`, defaults to `true`. When `false`: section hidden, discovery skipped, no contributions registered, persisted state preserved for clean re-enable. Governor policy may include `extensionPlatform: false` as a future addition.
- **Per-migration kill switches**: every future migration release adds a `MIGRATION_<FEATURE>` experiment, default-on, with the platform-level experiment overriding when off. CI exercises both gate states. Migration experiments soak for at least two minor versions before retirement.

### Telemetry

All `extensions.*` events go through the Extension Telemetry Layer, which wraps `TelemetryService` with allowlist enforcement.

**Always-allowed fields:** counts, status enums (`Root Discovery State`, `Must-show Status`, drift status), diagnostic codes, severity, durations (ms), boolean flags from existing experiments.

**Identifier fields (`extensionId`, `contributionId`)** use **Provenance-gated Telemetry** with two independent gates that BOTH must pass:

1. The value matches the **Reserved Extension Identity Prefix** regex (`^mux(\..*)?$`).
2. The source `rootKind === "bundled"`.

Either gate failing rejects the field. This is defense-in-depth: a regression in the Manifest Validator's reserved-prefix enforcement (which would let a non-bundled Extension claim `mux.evil`) does not regress the telemetry boundary because the rootKind check still applies.

When either gate fails, the wrapper rejects any string field outside the always-allowed aggregate set.

**Never emitted:** project paths, package names, third-party Extension identities, requested-permission lists, file paths, lockfile contents.

**v1 events** (stable names):

- `extensions.discovery.completed`
- `extensions.discovery.failed`
- `extensions.platform.toggled`
- `extensions.migration.activated` (first-party only)
- `extensions.consent.shortcut.accepted`
- `extensions.consent.shortcut.rejected`
- `extensions.grant.recorded`
- `extensions.grant.revoked`
- `extensions.enabled.toggled`
- `extensions.reload.invoked`
- `extensions.cache.miss`
- `extensions.cache.hit`
- `extensions.diagnostic.emitted`

No sampling in v1. The full event list is documented in `docs/extensions/telemetry.mdx` so users can audit it.

### Migration Contract (binding for all future migration releases)

Every built-in→bundled-Extension migration release MUST satisfy:

1. **Identity preservation** via a published **Migration Identity Map**. Persisted user state referencing the pre-migration identifier (e.g., `ThemeMode "dark"`) continues to resolve to the migrated contribution.
2. **Migration Fallback**. The host code path that consumes the migrated capability has a deterministic, no-Extension fallback when the contribution is unavailable, invalid, or its descriptor version is unsupported. The fallback is invisible at runtime (debug log only).
3. **Snapshot atomicity**. The host reads only from the current Extension Snapshot. If discovery is in flight, the host uses the prior snapshot or the fallback. Never read from a partial snapshot.
4. **Old-data tolerance**. Persisted user state continues to resolve via the Migration Identity Map after upgrade.

Each migration release MUST also:

- Add a `MIGRATION_<FEATURE>` experiment to `EXPERIMENT_IDS` (default-on).
- Include CI tests for both gate states (extension path and fallback path).
- Document the migration in release notes with a deep link.
- Be planned and signed off independently of the v1 platform release.

### Performance Budgets (soft, telemetry-validated)

- **Cold start**: discovery does not block first user-visible render. The Snapshot Cache provides synchronous initial state; discovery runs asynchronously and emits via `extensions.onChanged`.
- **Per-root discovery**: 10s timeout; p50 under 200ms for ≤20 Extensions per root.
- **Reload after watcher event**: completes within 10s; debounce window 500ms.
- **Capability queries (`getContributions(type)`)**: O(n) per snapshot version, no synchronous I/O. Memoized per snapshot version.
- **Snapshot cache load + parse**: under 50ms p50 for reasonable extension counts.
- **Activation Discovery file read**: 5s per file timeout.

CI does not enforce these in v1. Telemetry instruments durations so we can validate them in production and add CI gates later if needed.

---

## Testing Decisions

A good test:

- Verifies external behavior at the boundary the user (or other module) actually depends on.
- Avoids asserting prose, internal state shapes, or implementation details that would change if the same behavior were re-implemented.
- Avoids tautological tests that re-assert constants from the same diff that introduced them; prefer behavioral assertions over literal strings.
- Uses a real instance of side-effect modules (filesystem, persistence) when feasible, with `spyOn` for error injection or call tracking, per the project's HistoryService testing convention.

### What we will test, by module

- **Manifest Validator** (unit): exhaustive Zod-driven coverage of the v1 envelope, identity regex, closed `contributes` shape, descriptor version handling (additive optional → `info`, unknown version → contribution-level `error`), inferred registration permission materialization, requested-vs-used permission consistency, and (security) **Reserved Extension Identity Prefix** rejection: a non-bundled `rootKind` declaring `mux` or `mux.*` must produce an `extension.identity.reserved` `error` and yield no contributions.
- **Permission Calculator** (unit): effective permission computation, drift status transitions, behavior when grant records reference vanished extensions, behavior when descriptor versions evolve.
- **Contribution Conflict Resolver** (unit): identity conflicts, contribution-id conflicts, precedence ordering, Core Extension shadowing protection.
- **Extension Path Containment** (unit): relative-only enforcement, traversal rejection, internal-symlink rejection, `realpath`-based containment with allow-missing-leaf semantics.
- **Extension Discovery Service** (integration with real fixture filesystem): bundled root with the demo extension; user-global root with synthetic Extensions of every contribution type; project-local root in trusted/untrusted states; conflict scenarios (duplicate IDs at extension and contribution level); failure modes (timeout per root, malformed manifests, symlinked Contributed Paths). Each test asserts both the resulting Extension Snapshot and the typed diagnostics.
- **Extension Registry Service** (integration): snapshot transitions (`pending` → `running` → `ready` / `failed`), atomic snapshot replacement (no consumer ever sees a partial snapshot), per-root reload behavior, multi-window propagation via subscriptions.
- **Global Extension State Store / Project-local Extension State Store** (integration): round-trip writes via `editConfig`, atomic temp-rename, malformed-file self-healing per the master rule, three documented invariants (no implicit trust, no implicit grants, bundled state restoration), schema-version mismatch handling.
- **Snapshot Cache** (integration + security): version-checked invalidation including state-file mtime/hash mismatch, atomic writes, cold-start first-paint contract, and (security) the **Capability Path** never reads the cache — capability queries against an unconfirmed snapshot return empty (or built-in-only) regardless of cache contents. A regression test mutates the cache to claim availability for a contribution that the live registry does not know about and asserts that `getContributions(type)` ignores the lie.
- **Root Watcher** (integration): debounce behavior, watcher start/stop on trust-state changes, watcher absence on bundled root, graceful degradation when `fs.watch` fails.
- **Extension IPC Layer** (integration): each ORPC route hits the Registry Service and returns the expected snapshot/diagnostic shape. `extensions.onChanged` correctly multicasts to multiple subscribers.
- **Extensions Settings Section** (`tests/ui` with happy-dom): rendering for each meaningful state combination — empty user-global, user-global with Extensions in each Must-show Status, project-local hidden when absent, project-local untrusted with inspection notice, project-local trusted with the granular flow. Consent Shortcut modal opens with the correct summary and `Review individually` link. Drift surfaces as `Pending re-grant` pill without a modal. Section-local keyboard shortcuts fire the right actions and ignore editable elements. Conflict diagnostics render at the contribution row and the section header. Mobile breakpoint hides shortcut hints. Components requiring popovers/dropdowns use the conditional-rendering pattern, per project convention (Radix Popover portals do not work in happy-dom).
- **Extension Telemetry Layer** (unit + security): **Provenance-gated Telemetry** regression test asserts that no event payload from a non-bundled `rootKind` contains identifying string fields, even when the value matches the reserved `mux.*` regex (i.e., a third-party squatter scenario must still be rejected). Allowlist regression test asserts that no event payload contains a string field outside the always-allowed aggregate set when either gate fails. Tests cover every event in the v1 catalog.

- **Grant Record drift** (unit + integration): asserts that adding a new contribution type to an Extension between releases produces drift via the Inferred Registration Permission delta (not just operational permission changes), and that the `Pending re-grant` Must-show Status appears on the card without a modal. Asserts that previously available contributions remain available across the drift transition.

- **Stale Record handling** (integration): asserts that removing an Extension from disk leaves its persisted state visible as a Stale Record with `Forget` and `Keep` actions; asserts that `Forget` deletes the record only after explicit confirmation.

- **Pre-trust project-local discovery** (integration): asserts that for a project with `.mux/extensions/` present and project trust ungranted, no `package.json` reads occur in the project-local extension root (verified via `spyOn` on the storage layer). Asserts that the project-local subsection appears with the project-trust prerequisite affordance and zero Extension cards.
- **End-to-end smoke** (`tests/e2e`, real Electron, single test): boot Mux with `EXTENSION_PLATFORM` enabled, verify the Demo Extension's `mux-extensions` skill is discoverable through the existing slash menu; toggle the experiment off, restart, verify the section is hidden and discovery did not run.

### Prior art

- **Real-instance pattern**: HistoryService in `src/node/services/`. We adopt the same `createTestExtensionRegistry()` style for the Registry Service: real instance + spies for call tracking, real I/O against a temp directory, no mocks for the storage layer.
- **Self-healing pattern**: `WorkspaceMcpOverridesService` (`src/node/services/workspaceMcpOverridesService.ts`) is the canonical reference for project-local state files (`mcp.local.jsonc`). The Project-local Extension State Store mirrors this pattern, including gitignore enforcement.
- **Reactive-context pattern**: `PolicyContext` (`src/browser/contexts/PolicyContext.tsx`) is the reference for `extensions.onChanged` subscription handling on the frontend.
- **Settings section pattern**: existing sections in `src/browser/features/Settings/Sections/`. The Extensions section follows their convention for layout, scoping, and `useSettings` integration.
- **Path containment**: `ensurePathContained` and `inspectContainmentOnRuntime` (`src/node/services/tools/skillFileUtils.ts`, `runtimeSkillPathUtils.ts`). The Extension Path Containment module reuses these and adds the in-package no-symlink rule.
- **Schema definition pattern**: existing Zod schemas in `src/common/orpc/schemas/`. v1 adds `extension.ts` and per-contribution descriptor schemas using the same conventions, including `.nullish()` for optional input fields per project convention.
- **Tool policy filtering**: `applyToolPolicy` (`src/common/utils/tools/toolPolicy.ts`) is the reference for treating "policy" as Mux's existing tool-filtering language. Extension lifecycle hooks deliberately use the renamed term **Agent Lifecycle Hook** to avoid collision.

### Pre-release dogfood checklist

A `docs/extensions/release-checklist.mdx` document MUST be created before the v1 release and exercised manually as part of the release sign-off. **Each step requires screenshot evidence; the kill-switch toggle and the Consent Shortcut flow additionally require a short screen-recorded video** (per the project's planning preference). Evidence is attached to the release PR.

- Cold start with no user-global root: no errors; section shows the initialize affordance. **Screenshot.**
- Cold start with malformed user-global `package.json`: section shows the failure card; app starts normally. **Screenshot.**
- Run `Initialize User Extensions Root`; install a third-party Extension via `bun add`; run `Reload Extensions`; verify it appears. **Screenshot before and after.**
- Open a project containing `.mux/extensions/` with project trust ungranted; verify the project-local subsection shows the project-trust prerequisite and no cards. Grant project trust; verify Safe Manifest Inspection runs and cards appear in inspection-only mode. **Screenshot of each state.**
- Open a project-local Extension's Consent Shortcut; capture the summary and verify the listed identity, distribution, and requested permissions. Click `Review individually` and exercise the granular Trust → Enable → Grant flow. **Video.**
- Update an installed Extension to add a new requested permission; verify `Pending re-grant` appears without a modal; verify previously available contributions remain available. **Screenshot.**
- Update an installed Extension to add a new contribution type (introducing a new Inferred Registration Permission); verify drift surfaces and the new contribution remains unavailable until re-grant. **Screenshot.**
- Toggle `EXTENSION_PLATFORM` off; verify the section disappears and discovery stops; toggle it back on; verify all grants and trust survived. **Video.**
- Install a non-bundled Extension that declares `mux.foo` as its identity; verify it is rejected with `extension.identity.reserved` and contributes nothing. **Screenshot.**
- Run `bun run debug extensions` in cold, post-install, and post-failure states; verify the JSON output and that no third-party identifiers appear in any telemetry payload during the same session (spot-check). **Output capture.**
- Remove an installed Extension from disk; reload; verify the Stale Record shows in the Section with `Forget` and `Keep` actions. **Screenshot.**

---

## Out of Scope

The following are explicitly NOT part of v1. Each requires its own design pass.

- **Extension code execution.** No `hostEntryPoints`, no `activationEvents`, no extension-authored handlers. Tools, runtime drivers, panels, agent lifecycle hooks, and secret providers are inspection-only descriptors. (See ADR-0002.)
- **Migration of any built-in feature.** Themes, layouts, bundled agents/skills, 1Password, runtimes, browser, desktop. v1 is a Pure-additive Release. (See ADR-0004.)
- **Package management UX.** Install/update/remove from inside Mux UI; registry browsing; one-click install URLs; running `bun add` or any other package manager on the user's behalf, and running any package manager during the bundled-extension build itself.
- **Package-provided extension icons.** No `icon` field in v1 manifests; inspection UI uses generic icons only. Adding package-provided iconography requires a sanitization design (the project's renderer-XSS rules apply to any SVG rendering).
- **Extension signing, marketplace, or registry.** v1 has no signing scheme, no Mux-operated registry, no marketplace browsing, and no curated extension catalog. Authors publish to npm independently if they choose; v1 does not consume registry metadata.
- **Schema publishing.** v1 does not publish the manifest or descriptor JSON Schemas as standalone artifacts (npm package, schemastore.org, etc.). Authors validate against the Mux source. Publishing schemas is a future ergonomics improvement.
- **Third-party identity in telemetry.** v1 never emits third-party Extension or contribution identifiers in telemetry. This is enforced by **Provenance-gated Telemetry** and is non-negotiable; opt-in user controls for richer telemetry are deferred.
- **Capability Consumer integration for non-skill/agent contribution types.** v1 does not integrate Extension-provided themes, layouts, runtime presets, or commands into existing built-in surfaces. Each integration is a separate migration release with its own `MIGRATION_<FEATURE>` experiment per the **Migration Contract**.
- **Per-permission selective grants.** v1 supports only all-or-nothing per Extension.
- **Drift modals.** v1 uses Passive Drift Surfacing only.
- **Cross-section UI integration.** Themes / Runtimes / Secrets / Layouts sections do not show Extension-contributed entries in v1.
- **Onboarding affordance.** No toast, modal, walkthrough, or "new" indicator on first launch after upgrade.
- **OS-level file locking** for concurrent Mux processes.
- **Extensions installed inside workspace runtimes** (SSH, Docker, Devcontainer, Coder). v1 Extensions live on the backend filesystem only.
- **Extension Pack auto-activation.** Extension Packs are recognized as a concept but do not auto-activate transitive dependencies in v1.
- **`dependsOn`, `conflictsWith`, `replaces`** manifest fields. Excluded until enforced.
- **Forward-compatibility mechanism for new contribution types.** v1 uses a closed-shape `contributes`. Forward compatibility is designed when the first new type lands.
- **CI performance gates.** Budgets are documented and instrumented; enforcement is post-v1.
- **Fine-grained Governor policy controls** beyond a global `extensionPlatform` boolean. Per-publisher allowlists and per-permission policy controls are deferred.
- **npm publishing of bundled Extensions.** v1 inlines them into the Mux artifact only.

---

## Further Notes

### Companion artifacts

This PRD is the synthesis of an extensive design session captured in:

- **`rfc/extensions-platform-context.md`** — the canonical glossary and the full list of resolved ambiguities. Use these terms throughout code, comments, UI strings, docs, and reviews.
- **ADR-0001** — Manifest permissions are requests, not grants.
- **ADR-0002** — Stable v1 manifest excludes extension code execution surfaces.
- **ADR-0003** — Extension Identity is `mux.id`, distinct from Distribution Identity.
- **ADR-0004** — v1 is an additive platform with a demo extension and experiment kill switch.
- **ADR-0005** — v1 platform security boundaries: reserved identities, provenance-gated telemetry, display-only snapshot cache, no package-provided icons.

### Suggested implementation sequencing

The deep modules can be built and tested in isolation before the integration work begins. A reasonable PR sequence:

1. Manifest Validator (pure; complete unit test surface, including reserved-prefix rejection).
2. Permission Calculator (pure; normalized Grant Record drift).
3. Contribution Conflict Resolver (pure).
4. Extension Path Containment (small wrapper around existing helpers).
5. Snapshot Cache and the two State Stores (filesystem boundaries; integration tests; cache invalidation against state-file mtimes).
6. BundledExtensionRootResolver (dev vs packaged path resolution; integration test).
7. Extension Discovery Service (composes 1–6; integration tests against fixtures including pre-trust existence-only behavior).
8. Extension Registry Service (composes 7 + state stores; integration tests; emits events; explicit Inspection-vs-Capability paths).
9. Extension IPC Layer (thin glue with `{ rootId, extensionId }` mutators; integration tests).
10. Root Watcher (small wrapper; integration tests).
11. Extension Telemetry Layer (Provenance-gated allowlist; security regression tests).
12. Extensions Settings Section (UI; `tests/ui` coverage).
13. Platform Demo Extension under `packages/mux-extension-platform-demo/`.
14. Build pipeline Make targets (deterministic offline assembly), electron-builder integration, e2e smoke.
15. Release-checklist documentation with screenshot/video evidence template.

This sequencing keeps the test surface dense early and minimizes the radius of any single PR. Each step ships its own tests; later steps reuse earlier modules without modification.

### Open questions

These are deliberately deferred and tracked separately:

- The exact catalog of v1 **Command Targets** (which Mux-owned actions are stable enough to be invoked from Command Contributions). The PRD names a starter set; final enumeration belongs to the implementation PR.
- The exact set of allowed CSS variables for **Theme Contribution** tokens. v1 ships token-only themes; the variable list is curated during implementation.
- The Governor policy schema addition for `extensionPlatform`. Schema bump and forward-compat handling are part of the rollout PR rather than this PRD.
- Whether bundled Extensions get their own per-package version tracking later (currently lockstep with the Mux app).

### Naming discipline

The terminology defined in `rfc/extensions-platform-context.md` is normative. Reviewers should reject PRs that introduce synonyms (e.g., "plugin", "addon") for already-defined terms, or that conflate **Extension** with **File Customization** or **Trusted Extension Root** with **Enabled Extension**.
