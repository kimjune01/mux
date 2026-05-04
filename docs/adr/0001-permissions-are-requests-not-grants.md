# Manifest permissions are requests, not grants

Mux extensions list permissions in their manifest's `requestedPermissions` field, but the manifest is author-controlled, so we treat those entries as **Requested Permissions** that Mux must explicitly grant before they become **Effective Permissions** used by capability queries. This split protects users from extensions self-authorizing dangerous capabilities (`shell.execute`, `network`, `desktop.capture`) just by listing them in a `package.json`, and aligns the model with browser/OS permission systems that distinguish requests from grants.

## Considered Options

- **Manifest permissions are grants.** Rejected: extension authors would be the trust boundary, contradicting how users actually think about installable code.
- **Registration vs operational permissions in different fields.** Rejected as over-engineered for v1; we instead derive registration permissions from declared contributions and keep operational permissions explicit in `requestedPermissions`.

## Consequences

- Mux must persist a separate **Grant Record** (keyed by **Extension Identity**) with drift metadata to detect package or permission changes.
- Newly requested permissions added by an extension update never become effective without a new grant.
- Bundled extensions still go through the same model, with **Core Extensions** as the only protected first-party escape hatch.
