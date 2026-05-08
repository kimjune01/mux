# Mux Extension Platform

Mux's extension platform lets users and authors add capabilities to Mux without changing the core application.

## Language

**Extension**:
An installable Node package that declares a Mux manifest in `package.json`.
_Avoid_: Plugin, add-on, file customization

**Candidate Extension**:
A direct dependency of an extension root that may become an extension after its package manifest is resolved and validated.
_Avoid_: Transitive extension, dev dependency, optional dependency

**File Customization**:
A local file or directory discovered directly from `.mux/...` without a package manifest.
_Avoid_: Extension, plugin

**Agent or Skill Namespace**:
The shared ID space where built-in, file-customized, and extension-contributed agents or skills are resolved.
_Avoid_: Extension-local agent ID, extension-local skill ID

**Contribution**:
A capability description supplied by an extension or file customization and merged into a Mux surface.
_Avoid_: Plugin, feature

**Extension Root**:
An npm-compatible package project whose direct dependencies are candidate extensions.
_Avoid_: Extension folder, plugin directory, package folder scan

**Contributed Path**:
A manifest-declared package-relative file or directory path used by a contribution.
_Avoid_: Absolute path, symlinked asset path, package-external path

**Trusted Extension Root**:
An extension root whose candidate extensions Mux may consider for activation after normal enablement and permission checks.
_Avoid_: Enabled root, approved extension, inspected root, trusted project

**Enabled Extension**:
An extension whose valid contributions should participate in Mux after its extension root is trusted.
_Avoid_: Trusted extension, installed extension

**Available Contribution**:
A contribution that is currently safe and supported for Mux to use as an active capability.
_Avoid_: Contribution, declared contribution

**Optional Sub-capability**:
An explicitly optional part of a contribution that can be unavailable without making the whole contribution unavailable.
_Avoid_: Partial contribution, warning-only requirement

**Requested Permission**:
A permission listed by an extension author in the extension manifest's `requestedPermissions` field.
_Avoid_: Granted permission, effective permission, manifest permission

**Granted Permission**:
A permission Mux allows an extension to use in a specific trust context.
_Avoid_: Requested permission, manifest permission

**Grant Record**:
A persisted record keyed by extension identity that stores the normalized granted permission set (inferred registration plus operational), annotated with distribution and requested-permission metadata for drift detection.
_Avoid_: Package-version grant, manifest permission list, operational-only grant set

**Global Extension State**:
The `extensions` block in `~/.mux/config.json` holding enablement and Grant Records for bundled and user-global extensions, schema-versioned for forward/back compat.
_Avoid_: Per-extension config file, project-local global state

**Project-local Extension State**:
The `<project>/.mux/extensions.local.jsonc` file holding `rootTrusted` and per-extension enablement/Grant Records for project-local extensions; gitignored and self-healing on first read/write.
_Avoid_: Repo-tracked extension state, global storage of project-local trust

**Passive Drift Surfacing**:
The v1 behavior where new permission requests after an update are reflected in the card status (`Pending re-grant`) and diagnostics without modal interruption, while previously granted permissions remain effective.
_Avoid_: Drift modal, blanket disable on update, silent grant promotion

**Extension Diagnostic**:
A typed diagnostic event with a stable code, fixed severity, and fixed surfacing rules used by the Extensions Settings Section, the per-root subsection, the extension card, and the log.
_Avoid_: Free-form error string, severity-per-deployment, user-suppressed diagnostic

**Effective Permission**:
A requested permission that has also been granted to the extension.
_Avoid_: Requested permission, granted permission

**Registration Permission**:
An effective permission that allows a contribution type to participate in Mux.
_Avoid_: Operational permission, manifest-only declaration

**Inferred Registration Permission**:
A registration permission that is implied by a declared contribution type and materialized into normalized requested permissions.
_Avoid_: Manifest-only declaration, ad-hoc operational permission

**Operational Permission**:
An effective permission required by a contribution's behavior after it participates in Mux.
_Avoid_: Registration permission

**Contribution Permission Requirement**:
A contribution-level declaration of the operational permissions needed by that specific contribution.
_Avoid_: Extension-wide grant, requested permission

**Extension Identity**:
The stable `mux.id` that identifies an extension independently of its package name or version, using lowercase reverse-domain segments separated by dots.
_Avoid_: Package name, package identity, agent ID, skill ID

**Extension Identity Conflict**:
A discovery conflict where multiple candidate extensions claim the same extension identity.
_Avoid_: Extension override, implicit replacement

**Distribution Identity**:
The package name and version used to install or update an extension.
_Avoid_: Extension identity

**Contribution Identity**:
A globally unique identifier for a contribution within its contribution type.
_Avoid_: Local contribution ID

**Contribution Precedence**:
The ordering used to rank colliding contributions for diagnostics and conflict outcomes without allowing silent replacement.
_Avoid_: Discovery scan order, shadowing

**Contribution Identity Conflict**:
A conflict where multiple available-candidate contributions of the same type claim the same contribution identity.
_Avoid_: Shadowing, implicit replacement

**Manifest Version**:
The version of the extension manifest envelope (the `mux` object's shape, identity rules, permission model). Bumped only for breaking envelope changes. Mux rejects manifests whose declared version it does not recognize.
_Avoid_: API version, host API version, contribution schema version

**Descriptor Version**:
The per-contribution-type schema version. Additive optional fields don't bump it; breaking changes do. Defaults to the lowest version supported by the contribution type when omitted.
_Avoid_: Manifest version, host API version

**Host API Version**:
The version of the execution API exposed to extension code entry points.
_Avoid_: Manifest version

**Extension Lifecycle Trigger**:
A future Host API event that causes extension-authored code to load or run.
_Avoid_: Activation discovery, startup scan, stable-v1 activation event

**Extension Relationship Constraint**:
A future enforced relationship between extension identities, such as dependency, conflict, or replacement.
_Avoid_: Unenforced dependsOn, unenforced conflictsWith, unenforced replaces

**Code-bearing Contribution**:
A contribution that requires extension-authored code execution to function.
_Avoid_: Declarative contribution, host entry point

**Contribution Support Level**:
The host's current ability to make a contribution type available: available, inspection-only, or experimental.
_Avoid_: Contribution availability, permission status

**Agent Lifecycle Hook**:
An inspection-only extension contribution for future extension-authored behavior at specific agent lifecycle events.
_Avoid_: Policy, tool policy, Governor policy

**Theme Contribution**:
A token-based visual theme applied through Mux-owned CSS variables.
_Avoid_: Arbitrary CSS theme, stylesheet plugin

**Command Contribution**:
A palette entry that declaratively invokes a Mux-owned command target.
_Avoid_: Extension callback, internal command ID alias

**Command Target**:
A stable Mux-owned action contract that command contributions may invoke with declarative arguments.
_Avoid_: Frontend callback, raw command palette ID

**Layout Contribution**:
An importable layout template that users may copy into their own layout slots.
_Avoid_: Auto-assigned slot, live layout preset

**Panel Contribution**:
A descriptor for a future extension-provided UI panel that remains inspection-only until Mux defines a renderer host API.
_Avoid_: Renderer entry point, webview panel, built-in tab

**Extension Settings Surface**:
A Mux-owned settings UI for inspecting extensions, permissions, diagnostics, and contribution-specific management actions.
_Avoid_: Extension-defined settings section, renderer settings component, arbitrary settings form

**Extensions Settings Section**:
The single dedicated settings section in v1 that lists all roots, candidate extensions, statuses, requested permissions, contributions, and diagnostics, plus actions for init/reload/reveal.
_Avoid_: Distributed extensions surface, cross-section extension integration in v1

**Extension Card**:
The collapsed-by-default UI element representing one extension inside its root section, with a status pill that always reflects must-show states (conflict, pending re-grant, blocked, inspection only, enabled) regardless of expansion.
_Avoid_: Always-expanded panel, hidden conflict state, per-extension root-trust action

**Must-show Status**:
The card states that always render in the collapsed pill in priority order — Conflict, Pending re-grant, Blocked, Inspection only, Enabled.
_Avoid_: Hover-only state, expanded-only diagnostics

**External Secret Reference**:
A generic persisted reference to a secret managed by a named secret provider.
_Avoid_: Provider-specific secret key, URI-only secret reference

**Tool Contribution**:
An inspection-only descriptor for a future AI-callable tool that remains unavailable until executable handler support exists.
_Avoid_: Built-in command target, declarative HTTP tool, schema-only available tool

**MCP Server Contribution**:
An inspection-only descriptor for an MCP server configuration that may later be imported or enabled through explicit user action.
_Avoid_: Native tool contribution, auto-enabled MCP server

**Secret Provider Contribution**:
A descriptor for an external secret backend that can resolve external secret references once provider execution is supported.
_Avoid_: Provider-specific secret schema, literal secret value

**Secret Resolver**:
The required capability of a secret provider that resolves an external secret reference to a secret value.
_Avoid_: Secret picker, secret browser

**Secret Picker**:
An optional secret provider sub-capability that lets users browse or build external secret references in Mux-owned settings UI.
_Avoid_: Secret resolver

**Runtime Preset**:
A runtime contribution that preconfigures an existing built-in runtime and resolves to a built-in runtime configuration when used.
_Avoid_: Runtime driver, extension runtime config

**Runtime Driver**:
A runtime contribution that provides custom workspace lifecycle behavior and cannot be represented as a built-in runtime configuration.
_Avoid_: Runtime preset

**Blocked Runtime Workspace**:
A workspace whose configured runtime cannot execute until an unavailable runtime driver or incompatible runtime configuration is repaired.
_Avoid_: Default-runtime fallback, bricked workspace

**Preset Source Metadata**:
Optional workspace metadata that records which runtime preset produced a built-in runtime configuration.
_Avoid_: Required runtime dependency, extension runtime config, live preset reference

**Extension Pack**:
An extension whose purpose is to help install a curated set of other extensions without activating transitive dependencies by itself.
_Avoid_: Transitive extension, dependency bundle

**Core Extension**:
A bundled extension required for baseline Mux behavior and protected from user disablement or grant revocation.
_Avoid_: Built-in extension, first-party extension

**Pure-additive Release**:
A platform release that introduces extensibility without migrating any existing built-in feature into a bundled extension.
_Avoid_: Migration release, theme-migration release

**Migration Contract**:
The fixed set of rules every built-in-to-bundled-extension migration release must satisfy: identity preservation, fallback safety, snapshot atomicity, and old-data tolerance.
_Avoid_: Per-release migration policy, ad-hoc migration design

**Migration Fallback**:
The deterministic, no-extension code path a host subsystem keeps for a migrated capability when the bundled contribution is unavailable, invalid, or its descriptor version is unsupported.
_Avoid_: Hard-disabling fallback, error-only branch

**Migration Identity Map**:
The published mapping that lets persisted user state referencing the pre-migration identifier continue to resolve to the migrated contribution.
_Avoid_: Breaking rename, forced re-selection

**Migration Experiment**:
A default-on `MIGRATION_<FEATURE>` experiment introduced by each migration release that gates the host-side switch from the built-in path to the contribution path, with the platform-level `EXTENSION_PLATFORM` experiment overriding when disabled.
_Avoid_: User-facing fallback toggle, master-only kill switch, ad-hoc per-release flag

**Bundled Extension Workspace**:
A first-party extension that lives as a real package under `packages/<name>/` and is assembled into the bundled extension root at build time.
_Avoid_: In-repo extension folder, lint-enforced boundary package

**Platform Demo Extension**:
The single additive bundled extension shipped in v1 that contributes one new skill so the platform discovery path is exercised end-to-end without migrating any existing feature.
_Avoid_: Migration extension, core extension, multi-contribution sample

**User Extensions Root Init Action**:
A Mux-owned action that creates `~/.mux/extensions/` and a minimal `package.json` if missing, idempotent, never overwriting existing files.
_Avoid_: Package manager run, automatic dependency installation, lockfile management

**Reload Extensions Command**:
A command-palette and IPC command that re-runs root discovery and returns per-root status.
_Avoid_: App restart, package install, dependency upgrade

**Project-local Consent Primitives**:
The three explicit user actions for project-local extensions — trust root, enable extension, grant requested permissions — that compose into the platform's request/grant separation.
_Avoid_: One-click trust-and-enable, automatic enablement, blanket project trust

**Consent Shortcut**:
A summarizing UI affordance that performs trust root, enable, and grant in one confirmation when the user has reviewed the consequences.
_Avoid_: Silent bulk approval, fine-grained per-permission grant

**Safe Manifest Inspection**:
Reading extension package metadata without executing extension code so Mux can show diagnostics, requested permissions, and consent prompts.
_Avoid_: Activation, trust, enablement, referenced-file validation

**Activation Discovery**:
Reading and validating referenced declarative files for trusted, enabled extensions so their contributions can become available.
_Avoid_: Safe manifest inspection, package installation, code execution

**Root-isolated Failure**:
A discovery failure mode where a failed extension root contributes no active capabilities while successful roots continue to work.
_Avoid_: Empty registry fallback, stale contribution fallback

**Root Discovery Attempt**:
A bounded read-only attempt to inspect one extension root and its direct dependency manifests.
_Avoid_: Global discovery run, package installation, entry-point loading

**Extension Snapshot**:
A coherent registry view built from completed root discovery attempts and used for inspection and capability queries. Each root carries its own **Root Discovery State** so settings can render incrementally while activation atomically swaps to the latest coherent results.
_Avoid_: Mutable partial registry

**Snapshot Cache**:
The on-disk copy of the latest Extension Snapshot at `~/.mux/extension-snapshot.cache.json`, version-checked, atomically written. Populates the inspection path only; the capability path returns empty or built-in-only results until live discovery completes.
_Avoid_: Source of truth, security-affecting cache, persistent grant cache, capability-path input

**Stale Record**:
A persisted enablement or Grant Record whose extension is no longer present in the current Extension Snapshot; surfaced in inspection UI for explicit Forget or Keep, never auto-deleted.
_Avoid_: Silent record deletion, automatic cleanup, ignored persisted state

**Root Discovery State**:
The per-root status (`pending`, `running`, `ready`, `failed`) carried inside an Extension Snapshot so UIs can render in-flight discovery and reload progress.
_Avoid_: Global discovery flag, last-known-good fallback

**Capability Consumer**:
A built-in Mux subsystem (theme picker, runtime factory, command palette, agent/skill discovery, etc.) that reads Available Contributions from the live registry to render or execute capabilities, distinct from the inspection path.
_Avoid_: Inspection path consumer, settings-only consumer, snapshot-cache reader

**Inspection Path**:
The read path used by Settings UI and diagnostics that may render from a Snapshot Cache and may include unavailable contributions for explanation.
_Avoid_: Capability path, security-derived rendering surface

**Capability Path**:
The read path used by Capability Consumers; it returns only Available Contributions computed from the live Extension Snapshot, never from the Snapshot Cache.
_Avoid_: Inspection path, cached availability lookup

**Provisional Descriptor**:
A descriptor for an inspection-only contribution type whose schema may evolve in breaking ways before the type reaches `available` Contribution Support Level, without bumping descriptor version.
_Avoid_: Stable descriptor, frozen-on-publish descriptor

**Reserved Extension Identity Prefix**:
The `mux` and `mux.*` namespace, valid only for Extensions discovered in the bundled root; the Manifest Validator rejects claims to this prefix from non-bundled roots with an `extension.identity.reserved` diagnostic.
_Avoid_: Soft convention, regex-only enforcement, namespace squat

**Provenance-gated Telemetry**:
Telemetry identity-field emission that requires both the Reserved Extension Identity Prefix match and bundled-root provenance, so a third-party squatter cannot exfiltrate via the allowlist even if validator enforcement regresses.
_Avoid_: Regex-only allowlist, namespace-only identity gate

**Extension Activation State**:
The four-stage v1 lifecycle for a contribution type: `schema-supported` (manifest accepts it), `activation-discovered` (Activation Discovery validates referenced files), `capability-consumed` (a Capability Consumer integrates it), and `inspection-only` (visible in Settings without consumer integration).
_Avoid_: Available, supported, schema valid

## Relationships

- An **Extension Root** contains zero or more direct dependencies that may be **Candidate Extensions**.
- Only direct `dependencies` of an **Extension Root** are **Candidate Extensions**.
- Package resolution locates **Candidate Extension** manifests but does not broaden discovery beyond direct `dependencies`.
- A **Contributed Path** must be package-relative, stay inside the extension package, and avoid symlinks inside the package.
- A **Trusted Extension Root** may contain **Enabled Extensions**.
- **Safe Manifest Inspection** can occur before an **Extension Root** is trusted or an **Extension** is granted permissions.
- Existing project trust may permit **Safe Manifest Inspection** of a project-local **Extension Root**, but it does not make that root a **Trusted Extension Root**.
- **Activation Discovery** occurs only after root trust and extension enablement, and validates referenced declarative files for available contributions.
- With **Root-isolated Failure**, a failed **Extension Root** provides no **Available Contributions** but does not suppress successful roots.
- A **Root Discovery Attempt** has its own timeout and does not install packages or load extension code.
- An **Extension Snapshot** is replaced only with coherent results, not with a mutable partial discovery state, but it carries per-root **Root Discovery State** so UIs can render in-flight discovery without exposing partial activation.
- A **Snapshot Cache** mirrors the latest Extension Snapshot to disk so first paint can render before discovery completes; it feeds the **Inspection Path** only and is never read by **Capability Consumers** on the **Capability Path**.
- The **Capability Path** returns only **Available Contributions** computed from the live Extension Snapshot; cache invalidation includes the mtimes/hashes of Global Extension State and Project-local Extension State files so trust and grant changes are never missed.
- A **Capability Consumer** integrates an extension contribution type into a built-in Mux surface; v1 has **no** Capability Consumer integration for extension-provided themes, layouts, runtime presets, or commands — those are `inspection-only` until specific migration releases land.
- An **Extension** has exactly one **Extension Identity** and one **Distribution Identity**.
- An **Extension Identity Conflict** prevents implicit activation or replacement until resolved.
- A **Core Extension** is always bundled with Mux, but not every bundled extension is a **Core Extension**.
- The **Reserved Extension Identity Prefix** (`mux` and `mux.*`) is valid only for Extensions discovered in the bundled root; non-bundled claims are rejected by the Manifest Validator with an `extension.identity.reserved` diagnostic.
- **Provenance-gated Telemetry** combines the Reserved prefix with bundled-root provenance as a defense-in-depth gate for identity-field emission.
- An **Extension** declares zero or more **Contributions**.
- A **Contribution** has a **Contribution Identity** that is globally unique within its contribution type.
- **Contribution Precedence** ranks extension contribution collisions as trusted project-local, then user-global, then bundled, except protected **Core Extension** contributions.
- A **Contribution Identity Conflict** makes colliding contributions unavailable unless a future enforced replacement mechanism permits replacement.
- An **Extension** may list operational **Requested Permissions** in its manifest using `requestedPermissions`.
- Registration permissions are **Inferred Registration Permissions** materialized from declared contribution types.
- A **Grant Record** stores the normalized granted permission set (inferred registration plus operational) by **Extension Identity** while preserving **Distribution Identity** and requested-permission metadata for review; enablement alone never grants registration permissions.
- **Global Extension State** in `~/.mux/config.json` carries enablement and Grant Records for bundled and user-global extensions; bundled extensions store only `enabled` and have no Grant Records.
- **Project-local Extension State** in `<project>/.mux/extensions.local.jsonc` carries `rootTrusted` plus per-extension enablement and Grant Records, mirroring the existing `mcp.local.jsonc` convention.
- A **Contribution** may declare **Contribution Permission Requirements** for the operational permissions it needs.
- An **Enabled Extension** can provide **Available Contributions** only when it belongs to a **Trusted Extension Root**.
- A **Contribution** becomes an **Available Contribution** only when both its **Registration Permission** and required **Contribution Permission Requirements** are **Effective Permissions**.
- Unavailable **Contributions** remain visible for inspection and diagnostics but are excluded from capability queries.
- A **File Customization** can provide **Contributions** without being an **Extension**.
- Extension-contributed agents and skills participate in the existing **Agent or Skill Namespace** and use existing ID schemas.
- File customizations take precedence over extension-contributed agents and skills in the same **Agent or Skill Namespace**.
- A **Contribution** belongs to exactly one source: either an **Extension** or a **File Customization**.
- Contribution availability is atomic unless a schema explicitly models an **Optional Sub-capability**.
- Stable manifest fields describe supported contracts; code entry-point fields, **Extension Lifecycle Triggers**, and **Extension Relationship Constraints** are excluded until Mux can enforce them.
- A **Code-bearing Contribution** can be declared only through stable descriptor fields and remains unavailable until supported code execution exists.
- Inspection-only contribution descriptors in v1 are **Provisional Descriptors**: their schemas may evolve in breaking ways before reaching `available` Contribution Support Level without bumping descriptor version.
- An **Agent Lifecycle Hook** is a code-bearing contribution and remains inspection-only until supported code execution exists.
- A **Tool Contribution** remains inspection-only until Mux can provide executable handler support.
- An **MCP Server Contribution** remains inspection-only in stable v1 and does not modify MCP config or start/connect to servers automatically.
- A **Contribution Support Level** describes host support for a contribution type before trust, enablement, and permissions are considered.
- A stable **Theme Contribution** provides validated design tokens, not arbitrary CSS selectors or stylesheets.
- A stable **Command Contribution** invokes a **Command Target** rather than extension-authored code or raw internal command IDs.
- A stable **Layout Contribution** is copied into user-owned layout slots when imported and does not occupy slots automatically.
- A v1 **Panel Contribution** is inspection-only and cannot provide render or view fields until Mux defines a renderer host API.
- Stable v1 uses Mux-owned **Extension Settings Surfaces** instead of extension-defined settings sections.
- Multi-provider secrets use generic **External Secret References** rather than provider-specific persisted keys.
- A **Secret Provider Contribution** owns references identified by its provider identity.
- A **Secret Provider Contribution** requires a **Secret Resolver** and may offer a **Secret Picker** as an **Optional Sub-capability**.
- A **Runtime Preset** persists as a built-in runtime configuration with optional **Preset Source Metadata**.
- **Preset Source Metadata** is display and diagnostic metadata only; it does not affect runtime execution.
- A **Runtime Driver** is the only runtime contribution that requires an extension runtime configuration.
- A workspace with an unavailable **Runtime Driver** becomes a **Blocked Runtime Workspace**: readable and repairable, but not executable.
- An **Available Contribution** is always a **Contribution**, but a **Contribution** may be unavailable because it is invalid, unsupported, untrusted, disabled, or missing permissions.

## Example dialogue

> **Dev:** "Should this custom skill appear in the Extensions page?"
> **Domain expert:** "Only if it comes from an **Extension** package; a `.mux/skills` directory is a **File Customization** that may still provide a skill **Contribution**."

## Flagged ambiguities

- "Extension" was used broadly for all custom behavior and narrowly for package-based extensibility; resolved: **Extension** only means a Node package with a Mux manifest.
- "Disabled" was used for both root trust and per-extension activation; resolved: **Trusted Extension Root** and **Enabled Extension** are separate states.
- "Contribution" was used for both manifest descriptors and usable capabilities; resolved: **Contribution** means the descriptor, while **Available Contribution** means a descriptor that can actively participate in Mux.
- "Permissions" was used as if manifest declarations granted authority; resolved: manifest `requestedPermissions` entries are **Requested Permissions**, and registries enforce **Effective Permissions**.
- "Silently dropped" contributions were ambiguous; resolved: unavailable **Contributions** are visible to inspection and diagnostics, but absent from capability queries.
- Extension identity was ambiguous between package name and `mux.id`; resolved: **Extension Identity** is `mux.id`, while package name and version are **Distribution Identity**.
- Contribution identity was ambiguous between local and global IDs; resolved: **Contribution Identity** is globally unique within its contribution type.
- `apiVersion` was ambiguous between manifest schemas and code execution APIs; resolved: **Manifest Version** covers declarative descriptors, while **Host API Version** is separate future execution compatibility.
- Extension-pack installation was ambiguous about transitive activation; resolved: only direct **Extension Root** dependencies are candidate **Extensions**, and an **Extension Pack** does not activate its transitive dependencies by itself.
- Bundled extension trust was ambiguous; resolved: bundled extensions use the same permission model, with **Core Extensions** as protected first-party capabilities.
- User-global extension defaults were ambiguous; resolved: user-global roots may be inspected by default, but newly discovered extensions receive grants only through a Mux-mediated consent flow.
- "Fail open at startup" was ambiguous between empty registry and partial success; resolved: startup uses **Root-isolated Failure**, where Mux opens and successful roots remain active while failed roots fail closed.
- The discovery timeout scope was ambiguous; resolved: timeouts apply per **Root Discovery Attempt**, and registry consumers read coherent **Extension Snapshots**.
- Dependency discovery was ambiguous across dependency fields and package-manager layouts; resolved: only direct `dependencies` are **Candidate Extensions**, with package resolution used only to locate their manifests.
- Permission classes were ambiguous between registration and behavior; resolved: **Available Contributions** require both **Registration Permissions** and **Operational Permissions** to be effective.
- Operational permission scope was ambiguous; resolved: grants are extension-wide for MVP, while **Contribution Permission Requirements** declare which operational permissions each contribution needs.
- Partial availability was ambiguous; resolved: **Available Contributions** are atomic except for explicitly modeled **Optional Sub-capabilities**.
- Code entry-point fields were proposed before the sandbox contract existed; resolved: stable v1 manifests exclude host entry-point fields until Mux defines a **Host API Version**.
- Stable v1 contribution scope was ambiguous; resolved: each contribution type has an explicit **Contribution Support Level** rather than implying all declared contribution types can become available.
- Theme contribution scope was ambiguous between arbitrary CSS and declarative tokens; resolved: stable-v1 **Theme Contributions** are token-based and applied through Mux-owned CSS variables.
- Extension-contributed agent and skill identity was ambiguous; resolved: they share the existing **Agent or Skill Namespace**, use existing ID schemas, and are lower priority than file customizations.
- Runtime preset persistence was ambiguous; resolved: **Runtime Presets** resolve to built-in runtime configurations, while **Runtime Drivers** are the only runtime contributions that need extension runtime configs.
- Runtime preset update semantics were ambiguous; resolved: **Runtime Presets** are snapshot-only at workspace creation time, and **Preset Source Metadata** is never a live runtime reference.
- Extension runtime driver failure semantics were ambiguous; resolved: unavailable drivers create a **Blocked Runtime Workspace** rather than hard-blocking workspace inspection or falling back to another runtime.
- Command contribution behavior was ambiguous without code execution; resolved: stable-v1 **Command Contributions** declaratively invoke Mux-owned **Command Targets** only.
- Layout contribution behavior was ambiguous with the existing slot model; resolved: stable-v1 **Layout Contributions** are importable templates, not live or auto-assigned slots.
- Panel contribution behavior was ambiguous without renderer code execution; resolved: v1 **Panel Contributions** are inspection-only descriptors with no render/view field.
- Settings section contributions were ambiguous without renderer code or forms DSL; resolved: stable v1 exposes Mux-owned **Extension Settings Surfaces**, not extension-defined settings sections.
- External secret reference format was ambiguous across providers; resolved: use generic **External Secret References** keyed by provider identity, while keeping legacy 1Password references as compatibility input.
- Secret provider scope was ambiguous between resolving and browsing; resolved: **Secret Resolver** is required, while **Secret Picker** is an optional sub-capability.
- Extension "policy" contributions conflicted with existing policy language; resolved: extension hook behavior is called **Agent Lifecycle Hook**, while **Policy** remains reserved for Mux/Governor governance.
- Tool contribution availability was ambiguous without handler execution; resolved: stable-v1 **Tool Contributions** are inspection-only and never exposed to the model.
- MCP overlap with tool extensibility was missing; resolved: stable-v1 **MCP Server Contributions** are inspection-only descriptors and never auto-enable servers.
- Extension path containment was ambiguous around symlinks; resolved: **Contributed Paths** reject symlinks inside the package even when the final target would be readable.
- Discovery file-reading scope was ambiguous; resolved: **Safe Manifest Inspection** reads only package manifests, while **Activation Discovery** validates referenced declarative files only for trusted and enabled extensions.
- `activationEvents` was ambiguous without code execution; resolved: stable v1 has no activation events, and future code execution uses **Extension Lifecycle Triggers** after Host API design.
- Relationship fields were proposed without enforcement; resolved: stable v1 excludes dependency/conflict/replacement fields until **Extension Relationship Constraints** are enforced.
- Project trust and extension-root trust were ambiguous; resolved: project trust may allow project-local **Safe Manifest Inspection**, but activation requires separate **Trusted Extension Root** consent and permission grants.
- Grant persistence was ambiguous between logical and package identity; resolved: **Grant Records** are keyed by **Extension Identity** and carry distribution/permission drift metadata.
- Root priority was ambiguous between scan order and override behavior; resolved: **Contribution Precedence** is separate from scan order and ranks trusted project-local, then user-global, then bundled extensions for diagnostics/conflict outcomes except for protected core contributions.
- Duplicate extension identity behavior was ambiguous; resolved: duplicate **Extension Identity** claims are **Extension Identity Conflicts**, not precedence-based overrides.
- Contribution collision behavior was ambiguous between shadowing and conflict; resolved: stable v1 treats duplicate **Contribution Identity** claims as **Contribution Identity Conflicts**, not silent overrides.
- Manifest permission field naming was ambiguous; resolved: stable-v1 manifests use `requestedPermissions` so author-declared permissions are not mistaken for grants.
- Registration permission boilerplate was ambiguous; resolved: registration permissions are **Inferred Registration Permissions** materialized from declared contributions, while operational permissions stay explicit in `requestedPermissions`.
- Forward compatibility for unknown manifest versions was ambiguous; resolved: stable v1 rejects unknown `manifestVersion` values rather than degrading silently.
- Required manifest field scope was ambiguous; resolved: stable v1 requires only `manifestVersion`, `id`, and `contributes`, with other fields optional and falling back to npm `package.json`.
- Extension identity character set was ambiguous against agent/skill IDs; resolved: **Extension Identity** uses dotted reverse-domain segments distinct from agent and skill ID schemas, with `mux` and `mux.*` reserved for first-party extensions.
- `contributes` shape openness was ambiguous; resolved: stable v1 uses a closed shape that rejects unknown keys; forward compatibility is deferred until a new contribution type is added in a future host version.
- v1 migration scope was ambiguous between additive platform and feature migration; resolved: stable v1 is a **Pure-additive Release**; built-in feature migration is deferred to later releases.
- Future migration release shape was ambiguous; resolved: every built-in-to-bundled-extension migration must satisfy the **Migration Contract** — identity preservation via a **Migration Identity Map**, **Migration Fallback** when the contribution is unavailable, snapshot atomicity (no reads from in-flight discovery), and old-data tolerance for persisted user state.
- Per-migration rollback was ambiguous between coarse and surgical; resolved: each migration release adds a default-on **Migration Experiment** that gates the host-side switch and is overridden by `EXTENSION_PLATFORM`; CI must exercise both gate states; migration experiments soak for at least two minor versions before retirement.
- Filesystem-watch scope was ambiguous; resolved: v1 watches manifest/lockfiles for the user-global root automatically; the project-local root is watched only when the extension root is Trusted; bundled is never watched; watchers are debounced and never recurse into `node_modules`; failures degrade silently to Reload-only.
- Demo Extension contents were ambiguous; resolved: the **Platform Demo Extension** ships as `@coder/mux-extension-platform-demo` under `packages/mux-extension-platform-demo/` and contributes a single advertised skill named `mux-extensions` whose body explains the user-facing platform model, with detailed authoring docs in `docs/extensions/authoring.mdx`.
- Performance posture was ambiguous; resolved: v1 documents soft budgets (cold start non-blocking via **Snapshot Cache**, per-root discovery 10s, reload debounce 500ms, capability queries O(n) per snapshot version, activation file reads 5s) without CI enforcement, with telemetry instrumented for later validation.
- Keyboard coverage for the Extensions Settings Section was ambiguous; resolved: palette commands handle all operations globally, plus section-local shortcuts (`R` reload, `J`/`K` navigate cards, `Enter`/`Space` expand, `E` toggle enable, `G` grant, `T` trust root on project-local headers, `D` diagnostics, `?` cheat sheet), all routed through the existing `KEYBINDS` system and visible in Settings → Keybinds.
- First-launch onboarding affordance was ambiguous; resolved: v1 ships no onboarding (no toast, modal, walkthrough, or "new" indicator); release notes call out the platform with a deep link, and the Demo Extension's `mux-extensions` skill is the in-app docs entry point.
- Build pipeline for **Bundled Extension Workspaces** was ambiguous; resolved: v1 supports both code-free and TS-built bundled extensions via Bun workspaces under `packages/*`; explicit Make targets (`bundled-extensions-validate`, `bundled-extensions-build`, `bundled-extensions-assemble`) wire into `make build`/`make static-check`/`make dev`/`make test`; bundled extensions are inlined via Electron `extraResources`, never published to npm in v1, and version-bumped in lockstep with the Mux app.
- Test strategy was ambiguous; resolved: v1 ships a layered set — unit (schemas, inference, drift, conflicts, diagnostics) + integration (real-fs discovery, registry transitions, Snapshot Cache, persistence self-healing, watcher behavior) + `tests/ui` for the Extensions Settings Section + exactly one `tests/e2e` smoke covering Demo Extension discovery and `EXTENSION_PLATFORM` toggling — plus a pre-release dogfood checklist in `docs/extensions/release-checklist.mdx`.
- Telemetry scope was ambiguous between blind shipping and identity leakage; resolved: v1 emits stable `extensions.*` events through the existing `TelemetryService` with aggregate-only fields by default and identifying fields (`extensionId`, `contributionId`) only when the extension identity matches `^mux\..*$`; no project paths, no third-party identities, no permission lists; an allowlist regression test enforces the rule, and the full event list is documented in `docs/extensions/telemetry.mdx`.
- Recovery semantics for persisted state and the Snapshot Cache were ambiguous; resolved: every persisted file is advisory and follows a master rule (atomic versioned writes, malformed/unknown-version reads treated as empty without deleting the file, per-record validation failures drop only that record), with three documented invariants — empty state never implies trust, empty state never implies grants, and a malformed bundled state restores default enablement; orphaned records become **Stale Records** rather than being auto-deleted; concurrent processes follow last-writer-wins without OS-level locking in v1.
- Bundled extension repo layout was ambiguous; resolved: bundled extensions are **Bundled Extension Workspaces** under `packages/<name>/`, assembled into the bundled extension root at build time so they exercise the full third-party discovery path.
- v1 bundled-content scope was ambiguous between empty scaffold and migrations; resolved: v1 ships exactly one **Platform Demo Extension** that contributes a single new skill, with no other contribution types and no `Core Extension` status.
- Third-party install UX in v1 was ambiguous between manual filesystem and Mux-run package manager; resolved: v1 ships a **User Extensions Root Init Action**, a **Reload Extensions Command**, and a "Show extensions root in file manager" action, but does not run a package manager itself.
- Project-local consent UX was ambiguous between one-click trust and full per-permission grants; resolved: v1 uses **Project-local Consent Primitives** (trust root, enable extension, grant permissions) with an optional **Consent Shortcut** that summarizes consequences, and no selective per-permission grants.
- Granular vs one-click consent path was ambiguous; resolved: v1 exposes the **Consent Shortcut** as the primary action and reaches the granular per-extension path through a "Review individually" link inside the shortcut summary, so both code paths exist and remain testable while the default UI stays one-click.
- Extensions UI placement was ambiguous between distributed sections and a dedicated section; resolved: v1 ships a single **Extensions Settings Section** with no cross-section integration; cross-section integration is deferred until migrations populate those sections meaningfully.
- Extensions UI reactivity model was ambiguous; resolved: v1 uses an `extensions.onChanged` push subscription against the **Extension Snapshot**, with per-root **Root Discovery State** so cold start, reload, and multi-window updates all flow through one channel.
- Empty-state behavior for the Extensions Settings Section was ambiguous; resolved: the section is always visible with platform actions and per-root empty states; the project-local root is rendered only when `.mux/extensions/` exists for the active project.
- Extension card density and root-trust placement were ambiguous; resolved: cards are collapsed-by-default with a **Must-show Status** pill, expand to show permissions/contributions/diagnostics, and `Trust root` lives on the project-local section header rather than on individual cards.
- Drift prompting model was ambiguous; resolved: v1 uses **Passive Drift Surfacing**, with no modal, while the **Effective Permission** rule continues to gate contributions strictly.
- Diagnostics surfacing was ambiguous; resolved: v1 uses typed **Extension Diagnostics** with stable codes, fixed severities, and fixed surfacing rules (header counts errors/warnings only; root subsection lists errors/warnings; cards show all severities; logs always receive everything).
- Extension exposure outside the Extensions Settings Section was ambiguous; resolved: v1 ships a fixed minimal palette set (open settings, reload, init root if missing, reveal root, review pending permissions if drift exists) and a `bun run debug extensions` command that prints the Extension Snapshot as JSON; cross-section integration is deferred.
- Desktop vs server scope was ambiguous; resolved: v1 supports the Extensions Settings Section in both desktop and dev server frontends; OS-only affordances are hidden or replaced (e.g., Reveal in finder → Copy path); extensions live on the backend filesystem and are never installed inside workspace runtimes in v1.
- Extension persistence layout was ambiguous; resolved: v1 stores **Global Extension State** under `extensions` in `~/.mux/config.json` and **Project-local Extension State** in `<project>/.mux/extensions.local.jsonc` (gitignored), with schema-versioned records, atomic writes, and self-healing on read.
- Manifest evolution boundary was ambiguous; resolved: **Manifest Version** bumps only for breaking envelope changes; each contribution type evolves under its own **Descriptor Version**. Additive optional fields produce an `info` diagnostic and are accepted; unknown descriptor versions produce a contribution-level `error` diagnostic without blocking the rest of the manifest.
- v1 rollout posture was ambiguous between always-on and experimental; resolved: v1 introduces a default-on `EXTENSION_PLATFORM` experiment with a clean disabled state (section hidden, discovery skipped, persisted state preserved for re-enable) and a Governor policy hook for enterprise kill-switch.
- Contribution Support Level was conflated with consumer integration; resolved: `available` describes platform support, while consumer integration is decided per **Capability Consumer**. v1 has no Capability Consumer integration for extension-provided themes, layouts, runtime presets, or commands; their **Extension Activation State** is `inspection-only` until specific migration releases land.
- Inspection-only descriptor stability was implied by inclusion in v1 schema; resolved: inspection-only contribution types ship as **Provisional Descriptors** that may evolve in breaking ways before reaching `available` Contribution Support Level without bumping descriptor version.
- Telemetry first-party boundary was regex-only; resolved: identity-field emission uses **Provenance-gated Telemetry** combining the **Reserved Extension Identity Prefix** match with bundled-root provenance.
- Reserved `mux.*` identity prefix was a soft convention; resolved: the Manifest Validator enforces the **Reserved Extension Identity Prefix** by rejecting non-bundled claims with an `extension.identity.reserved` diagnostic.
- Snapshot Cache security boundary was implicit; resolved: the cache populates the **Inspection Path** only; the **Capability Path** uses the live Extension Snapshot, and cache invalidation includes Global/Project-local Extension State mtimes.
- Grant Record contents were under-specified between operational-only and normalized; resolved: Grant Records store the normalized granted permission set (inferred registration plus operational); enablement alone does not grant registration permissions; the Consent Shortcut (or granular flow) grants the full set.
- Package-provided extension icons were allowed in the manifest; resolved: v1 removes the manifest `icon` field; inspection UI uses generic icons only; package-provided iconography is deferred until a sanitization design exists.
- IPC mutator scoping was ambiguous; resolved: all mutators identify the target with `{ rootId, extensionId }`, never with a vague `scope` parameter.
- Pre-trust project-local discovery scope was implied to read package manifests; resolved: until project trust is granted, project-local discovery performs existence detection only and does not read `package.json`.
- Bundled extension assembly used `bun install --no-save` language; resolved: assembly is deterministic copy/pack from pre-resolved workspace packages or packed tarballs, with no network access during build.
