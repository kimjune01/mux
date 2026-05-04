# Extension Identity is `mux.id`, distinct from Distribution Identity

The canonical identity of a Mux extension is its `mux.id` (a dotted reverse-domain string like `acme.kubernetes`), not the npm package name or version. Settings, enablement, and **Grant Records** are keyed by **Extension Identity**, while package name and version are kept as **Distribution Identity** metadata used for install/update and supply-chain drift detection.

## Considered Options

- **Key everything by npm package name.** Rejected: package renames would break user settings and grant history; reverse-domain notation also matches contribution-namespace expectations.
- **Compound identity `{ packageName, muxId }`.** Rejected: every consuming subsystem would have to reason about composite keys for marginal safety benefit over drift metadata.
- **Allow same-id duplicates as overrides.** Rejected; duplicate **Extension Identity** is treated as an **Extension Identity Conflict**, not an implicit replacement, until enforced **Extension Relationship Constraints** exist.

## Consequences

- Grants survive package renames and version bumps when the requested permission set is unchanged.
- Distribution-identity drift (different package, lower version, or new requested permissions) surfaces as inspection diagnostics and may force re-consent before grants apply to the new package.
- Future intentional replacement requires explicit, enforced relationship constraints rather than reusing a `mux.id`.
