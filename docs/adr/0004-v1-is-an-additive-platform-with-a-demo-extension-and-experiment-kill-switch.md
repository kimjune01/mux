# v1 of the extension platform is an additive release with a single demo extension and a default-on experiment kill switch

Stable v1 ships the extension platform itself — discovery, trust/grant model, contribution registries, and the Extensions Settings Section — but does **not** migrate any existing built-in feature into a bundled extension. The bundled extension root contains exactly one **Platform Demo Extension** that contributes a single new skill so discovery, **Activation Discovery**, contribution wiring, and the Extensions UI are exercised end-to-end without changing how any current feature behaves. The whole platform sits behind a default-on `EXTENSION_PLATFORM` experiment that, when disabled, cleanly hides the section, skips discovery, and preserves persisted **Grant Records** and trust state for clean re-enablement.

## Considered Options

- **Migration-first v1** (themes/layouts/agents/skills/1Password). Rejected: every migration requires hardened post-discovery fallbacks (theme paint races, runtime preset compat, 1Password resolver wiring) that we want to validate against a live platform first. A regression in cold-start theming or runtime resolution would affect every user.
- **Empty bundled root** (no demo extension). Rejected: leaves the entire contribution wiring untested in the shipped artifact and gives third-party authors no canonical reference.
- **First-class rollout without an experiment flag**. Rejected: the platform is a substantial new subsystem; we want a single switch to disable the entire surface without an emergency release if a critical bug lands.
- **Multi-contribution demo extension** (skills + theme + runtime preset + command). Rejected for v1 because it widens the failure surface of the demo itself; a skill-only demo keeps the validation signal pure.

## Consequences

- The v1 manifest contract (`manifestVersion: 1`, `requestedPermissions`, `Extension Identity` regex, closed `contributes` shape, no `hostEntryPoints`/`activationEvents`/relationship fields) is effectively frozen on release; subsequent platform releases evolve through **Descriptor Versions** and additive optional fields.
- Settings UI for v1 is consolidated in a single **Extensions Settings Section**; cross-section integration in General/Runtimes/Secrets/Layouts is deferred until migration releases populate those sections meaningfully.
- The Demo Extension's only responsibilities are: (a) keep discovery exercised on every cold start, (b) provide a canonical reference implementation for third-party authors, and (c) make the new section non-empty by default. It is not a `Core Extension` and users may disable it.
- The kill switch (`EXTENSION_PLATFORM` experiment + planned Governor policy hook) lets us roll back the platform surface via flag without altering persisted state, so users can re-enable without losing prior trust or grants.
- Migration of any built-in feature (themes, layouts, bundled agents, skills, 1Password, runtimes, browser, desktop) is explicitly future work and requires its own design pass per release; v1 does not commit to an order or timeline.
