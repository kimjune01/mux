# Stable v1 manifest excludes extension code execution surfaces

Stable `manifestVersion: 1` defines a purely declarative contract: it has no `hostEntryPoints`, no `activationEvents`, no extension-authored handlers, and code-bearing contribution types (tools, runtime drivers, panels, agent lifecycle hooks, secret providers, MCP servers) are descriptor-only and remain inspection-only until Mux defines a separate **Host API Version** with a real sandbox/isolation model. We took this path because manifest fields published in v1 are effectively forever, and we are not yet ready to commit to an isolation model (V8 isolates vs. workers vs. processes), an IPC protocol, or per-extension resource limits.

## Considered Options

- **Ship `hostEntryPoints` (main/renderer/agent) now, gated behind a feature flag.** Rejected: even an "experimental" name in a stable manifest creates ossification pressure.
- **Provide declarative HTTP/webview tools as a substitute.** Rejected: that is code execution by another name, with worse security properties (network, SSRF, exfiltration) than a properly designed Host API.

## Consequences

- Useful v1 contribution types are limited to declarative ones: themes (token-based), layouts (importable templates), agents, skills, runtime presets, and commands targeting Mux-owned **Command Targets**.
- MCP server contributions sit alongside as the practical bridge for AI-callable tools, but are also inspection-only until import/enable UX exists.
- Future code execution will arrive through a new `manifestVersion` and an explicit **Host API Version**, with **Extension Lifecycle Triggers** designed alongside the sandbox.
