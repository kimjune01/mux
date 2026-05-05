# @coder/mux-extension-platform-demo

The **Platform Demo Extension** — the canonical reference implementation
for the Mux Extension Platform.

## Why this package exists

- **It exercises the platform end-to-end.** Every release ships this
  Extension so the Discovery → Manifest Validation → Conflict Resolution →
  Permission Calculation → Activation pipeline is always in use, not just
  covered by tests.
- **It is the docs entry point.** The single skill this Extension
  contributes (`mux-extensions`) explains the user-facing platform model
  from inside Mux, so users can learn the model without reading external
  docs first.
- **It is the starter template for Extension authors.** Copy this package
  to start a new Extension; the manifest is minimal and complete.

This is **not** a Core Extension. Users can disable it from
**Settings → Extensions**.

## Layout

```
packages/mux-extension-platform-demo/
├── package.json    # npm manifest + Extension Manifest under "mux"
├── SKILL.md        # body of the contributed `mux-extensions` skill
└── README.md       # this file
```

## Manifest

The Extension Manifest lives under the `mux` key of `package.json`:

```json
{
  "mux": {
    "manifestVersion": 1,
    "id": "mux.platformdemo",
    "contributes": {
      "skills": [
        { "id": "mux-extensions", "body": "SKILL.md", "advertise": true }
      ]
    }
  }
}
```

The `mux.*` Extension Identity prefix is reserved for bundled Extensions
(see `docs/extensions/authoring.mdx`); third-party Extensions must use
their publisher namespace.

## Versioning

Bundled Extensions are versioned **in lockstep with the Mux app version**.
When you bump `package.json#version` at the repo root, bump this package's
version to match. There is no independent release cadence; bundled
Extensions are inlined into the Mux artifact and never published to npm in
v1.

## Authoring a new Extension from this template

1. Copy this directory to `packages/<publisher>-extension-<name>/` (for
   bundled) or to a new repo (for third-party / user-global / project-local
   distribution).
2. Update `name`, `description`, and the `mux.id` (use your publisher
   namespace; do **not** use `mux.*`).
3. Replace the contributed skill with whatever your Extension actually
   provides (skill, agent, theme, layout, runtime preset, command, …).
4. For local development, add the package to your project's
   `~/.mux/extensions/package.json` dependencies, then run
   **Reload Extensions** in the command palette.

See `docs/extensions/authoring.mdx` for the full manifest reference.

## License

AGPL-3.0-only — same as the Mux repository.
