# W2 worklog

On 2026-12-21 the W1 merge closed issue 2791. The W2 draft starts from that squash.
The package and root dependency files are untouched at this checkpoint.

## Design checkpoint

- **Public surface.** The root defines spaces, extensions and views. Separate DTO,
  hook, telemetry, migration and control-plane paths isolate costs and capabilities.
- **Vocabulary.** A target owns physical configuration. A space owns one namespace
  and journal. A plan binds immutable ordered changes to the observed baseline.
- **Ports.** Reuse W1 MigrationPort and DbTelemetryPort and the existing MeterPort.
  The storage adapter supplies a lock and durable observations. Four focused hooks
  keep interception synchronous and separate from async lifecycle work.
- **Constants.** Preserve RC.6, lower-case SQL SHA-256, the per-space __ns_migrations
  name, the 15,360-byte browser delta and the 20-name export budget.
- **Commit order.** Follow the [five slices](plan.md#ordered-commit-slices) for space
  metadata, DTOs, instrumentation, migrations and Kit, then consumer checks and docs.
- **Deferred scope.** Physical drivers, services, CDC, CLI, plugin adoption, MCP,
  Prisma removal and release qualification belong to W3 through W10.
- **Contributor path.** Start with `packages/database-drizzle/src/domain/space.ts`
  for space ownership. Extend only the matching capability subpath for other work.

At this checkpoint #3197 is a draft. The [research](research.md) captures upstream
controls on three runtimes. I verified the existing database reference has zero copy
findings and `deno info --json --frozen` resolves the W1 contracts. Product work awaits
an independent verdict on the [plan](plan.md).
