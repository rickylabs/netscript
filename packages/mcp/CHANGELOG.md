# Changelog

## Unreleased

- The approval of `db adopt` covers the `.prisma` files that the command converts and removes, the
  ones that it reports, and the Prisma config. A change of one of them needs a new approval. When
  these files cannot be read, the approval is refused.
- Bind status and performance tools to the selected AppHost, report sample provenance and explicit
  no-data/discovery diagnostics, and expose the telemetry provenance contract.

- Add bounded UI registry list/search/view tools and a structured ui:add command tool, with an
  injectable catalog port and an offline embedded Fresh UI adapter.

- Keep legacy project-doctor failures visible even with a service filter. A declared runtime with a
  stopped or unavailable AppHost intentionally reports `fail`, rather than `warn`, while keeping
  telemetry.

- Discover generated plugin API/child ownership from reconciled references with optional
  installation overrides. Keep malformed health-capable child declarations visible as warning
  checks, including in status polling. Standalone runtime polling remains neutral.

- Preserve telemetry when runtime inspection fails, expose failed inspection findings, and keep
  no-plugin and standalone telemetry verdicts unchanged. Use the shared cross-plugin roll-up.

- Include the host plugin doctor's shared runtime verdict in MCP doctor checks and application
  health reports. Preserve degraded plugins and named child states independently of telemetry
  traffic.
- Forward the plugin-owned health report types used by `DoctorCheck.runtimeHealth`.
