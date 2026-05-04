# v1 platform security boundaries: reserved identities, provenance-gated telemetry, display-only snapshot cache

The v1 extension platform enforces three layered security boundaries that together prevent third-party Extensions from impersonating first-party capabilities, exfiltrating data via telemetry, or affecting capability decisions before live validation completes. (1) The `mux` and `mux.*` Extension Identity prefix is the **Reserved Extension Identity Prefix** and is enforced by the Manifest Validator at discovery time: non-bundled roots claiming the prefix are rejected with `extension.identity.reserved` and contribute nothing. (2) **Provenance-gated Telemetry** requires both the reserved-prefix regex match AND `rootKind === "bundled"` for any identifier-field emission, so a regression in (1) does not regress (2). (3) The **Snapshot Cache** populates only the **Inspection Path**; the **Capability Path** returns empty or built-in-only results until live discovery recomputes Effective Permissions, so a stale or attacker-influenced cache cannot grant authority. v1 also drops the manifest `icon` field entirely until a sanitization design exists.

## Considered Options

- **Single-layer enforcement (regex-only or provenance-only).** Rejected: a regression in either gate would expose the platform; defense-in-depth keeps the boundary intact even if one mechanism fails.
- **Allowing arbitrary `Extension Identity` patterns from any root.** Rejected: third-party Extensions could squat the `mux.*` namespace and inherit telemetry-identity privileges or impersonate first-party for users who only inspect display names.
- **Trusting the cached snapshot for capability decisions.** Rejected: cache invalidation is best-effort across processes and across upgrade boundaries; decoupling the cache from the capability path means cache freshness only affects rendering speed, never authority.
- **Allowing package-provided extension icons in v1 with sanitization deferred.** Rejected: SVG rendering is in scope of the project's renderer-XSS rules; shipping `icon` without a sanitization design would either ossify an insecure surface or force a v1 retraction. Generic icons are acceptable for v1 inspection UI.

## Consequences

- The Manifest Validator takes `rootKind` as input and rejects reserved-prefix claims from non-bundled roots with a stable `extension.identity.reserved` diagnostic.
- The Extension Telemetry Layer requires both gates (reserved-prefix regex AND `rootKind === "bundled"`) for any `extensionId` / `contributionId` field; a unit test asserts that no event payload from a non-bundled root contains identifying string fields, even when the value matches the reserved regex.
- The Registry Service exposes separate **Inspection Path** and **Capability Path** read APIs; capability queries against an unconfirmed snapshot return empty (or built-in-only) and the consuming subsystem applies its **Migration Fallback** (when applicable).
- **Snapshot Cache** invalidation includes the mtimes/hashes of **Global Extension State** and **Project-local Extension State** files, so trust/grant changes never persist as a stale Inspection Path render across processes or upgrades.
- The manifest `icon` field is removed from v1; inspection UI uses generic icons. Authors who supply `icon` get an `info`-severity `manifest.unknown_field` diagnostic. Adding package-provided iconography requires a future sanitization design and an explicit ADR.
