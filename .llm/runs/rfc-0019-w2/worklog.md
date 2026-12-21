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

## Plan review 1

Gemini Helium High independently returned `FAIL_PLAN` on `1c266eadc54b64afa3894c999fb9267045ce29f1`.
The first report is archived in `reviews/plan-eval-1c266eadc.md` under the local
W2 archive named in [research](research.md). Its SHA-256 is
`00fcfebcc7c8d27976b9fbaf069c48e6c3c3710074ed6320804251f47337b11d`.

1. Required the complete quality gate, including root coverage and existing allowances.
2. Added the generated agent prose check beside the other four carrier checks.
3. Required both dry runs and assertions on the materialized member imports.
4. Reproduced the Zod error and specified mask intersection, strict input validation,
   inferred update types and the overlapping and mixed omission tests.
5. Named the composition modules and injected ports, isolated the DTO emitter from
   Kit, made the memory store exclusion explicit and pinned the browser inputs and
   failure conditions.

The second review must independently pass the revised plan. No implementation has begun.
