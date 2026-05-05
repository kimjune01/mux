---
name: mux-extensions
description: Explains how the Mux Extension Platform works — roots, trust, enable, grants, contributions, and the kill switch — from inside Mux.
---

# mux-extensions

A guide to the Mux Extension Platform — what an Extension is, where it lives,
how it gets activated, and how to reason about trust, permissions, and
contributions. This skill is contributed by the bundled Platform Demo
Extension and ships with every copy of Mux.

## What an Extension is

An **Extension** is an npm package whose `package.json` includes a `mux`
field — the **Extension Manifest**. The manifest declares:

- An **Extension Identity** (e.g., `publisher.name`) that is stable across
  versions.
- A `contributes` map listing what the Extension adds to Mux: skills, agents,
  themes, layouts, runtime presets, commands, and a few inspection-only
  descriptor types.
- Optional metadata (`displayName`, `description`, `requestedPermissions`,
  …).

Extensions never execute imperative bootstrap code at install time. The v1
manifest is purely declarative.

## Where Extensions live (the three Roots)

Mux discovers Extensions from up to three **Extension Roots**:

| Root          | Path                                  | Trust            |
| ------------- | ------------------------------------- | ---------------- |
| Bundled       | shipped inside the Mux app artifact   | always trusted   |
| User-global   | `~/.mux/extensions/`                  | always trusted   |
| Project-local | `<project>/.mux/extensions/`          | requires consent |

Each root is just a directory with a `package.json` whose `dependencies`
list the Extensions installed in that root. For user-global, you `cd` there
and run `bun add @publisher/foo`. For project-local, the project owner
checks the directory in (or doesn't) and Mux will only inspect or activate
its contents after you explicitly **Trust this project's extensions**.

## The Trust → Enable → Grant ladder

Three independent decisions gate every Extension:

1. **Trusted Extension Root.** Whether Mux is allowed to read the root at
   all (always true for bundled and user-global; requires explicit consent
   for project-local).
2. **Enabled.** Whether the Extension is turned on. Bundled Extensions
   default to enabled. You can disable any of them, including this one.
3. **Granted.** Whether each requested permission is approved. Without a
   matching Grant Record, the Extension's contributions are inspected but
   not made available to capability consumers.

The **Consent Shortcut** in the Extension Card bundles all three into one
confirmation when you want a casual install; **Review individually** exposes
the granular flow. Disabling does not revoke grants, and revoking does not
disable.

## Discovery, the Snapshot, and the kill switch

Mux runs **Extension Discovery** in three phases per root:

1. **Existence detection** — does the directory exist?
2. **Pre-trust gate** — for an untrusted project-local root, stop here.
   No `package.json` is read.
3. **Safe Manifest Inspection** — read the root `package.json`, walk its
   direct dependencies, validate each manifest, and (if enabled+granted+
   trusted) verify body files referenced by `skills` / `agents`.

The result is a **Snapshot** that the Extensions Settings Section renders
and that capability consumers (skills runner, agent registry, theme picker,
…) read from. A **Snapshot Cache** speeds cold start for the inspection
view; capability consumers never read the cache, only the live snapshot.

The whole platform is gated behind the `EXTENSION_PLATFORM` experiment.
Toggling it off hides the Extensions section, stops discovery, removes
contributions from the live registry, and **preserves your prior trust,
enablement, and grants** so toggling it back on restores the previous state
without re-prompting.

## Contributions and conflicts

Each Extension's `contributes` map lists declarative items keyed by type:

- **`skills`** / **`agents`** — file-bearing; `body` references a relative
  path inside the package (e.g., `SKILL.md`, `AGENT.md`).
- **`themes`** / **`layouts`** / **`runtimePresets`** / **`commands`** —
  declarative descriptors.
- Inspection-only **provisional descriptor** types
  (`tools`, `runtimeDrivers`, `mcpServers`, `panels`, `agentLifecycleHooks`,
  `secretProviders`) — visible in the Extensions UI in v1 but not yet wired
  to runtime; their schemas may evolve in breaking ways before stabilizing.

When two Extensions claim the same identity or the same contribution id,
Mux applies the **Effective Precedence Ladder**:

```
Core (bundled + isCore) > project-local > user-global > non-core bundled
```

Ties at the same precedence level drop **all** conflicting candidates so
that no side silently shadows the other. Conflict diagnostics appear on
each affected Extension Card.

## Privacy and the `mux.*` reservation

The `mux` and `mux.*` Extension Identity prefix is reserved. Only bundled
Extensions can claim it; the Manifest Validator rejects any non-bundled
manifest that tries.

Telemetry never emits project paths, package names, third-party Extension
identities, requested-permission lists, file paths, or lockfile contents.
The `extensionId` and `contributionId` fields are gated by **two**
independent checks (the value matches the reserved prefix **and** the
source is a bundled root) so a regression in either layer alone cannot leak
identifiers.

## Where to go next

- **Settings → Extensions** — toggle this Extension on/off, inspect the
  user-global and project-local roots, run **Reload Extensions**.
- **Reveal extensions root** — opens the bundled, user-global, or
  project-local root in your file manager so you can see the on-disk
  layout.
- **Extension authoring quickstart** — see `docs/extensions/authoring.mdx`
  for a copy-paste manifest plus the `@coder/mux-extension-platform-demo` source
  alongside this skill.

This Extension is **not Core**: you can disable it from the Extensions
Settings Section. Doing so removes the `mux-extensions` skill from the
skills picker but leaves the rest of the platform untouched.
