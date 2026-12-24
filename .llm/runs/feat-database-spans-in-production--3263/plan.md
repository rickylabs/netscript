# Plan: database spans of a generated project in production (#3263)

Base: `next` at `437b7aa85`. Archetypes: `@netscript/database-drizzle` is a core package, the five
dialect packages are adapters, `@netscript/cli` is the generator.

## Decision

A generated project records its queries in production too, without the statement. One option in the
project turns the recording off. The cost is measured on PostgreSQL before the default changes.

## What exists

- `developmentTelemetry()` returns `undefined` outside development. It is in no release: the package is
  not on JSR yet.
- `instrument.ts` adds the statement only when `queryText` is not `false` and the process runs in
  development. This rule stays as it is.
- `packages/cli` writes `developmentTelemetry` to `database/<engine>/mod.ts` and passes it to each target
  in `database/registry.ts`.

## Public surface

| Package | Change | Reason |
| --- | --- | --- |
| `@netscript/database-drizzle/telemetry` | `developmentTelemetry` is now `databaseTelemetry`, `DevelopmentTelemetryOptions` is now `DatabaseTelemetryOptions` | The function records in each environment. |
| `@netscript/database-drizzle/telemetry` | `DatabaseTelemetryOptions.enabled?: boolean` | The switch. It is next to `queryText`. |

## Order

1. Measure one PostgreSQL project with and without the instrumentation: no exporter, an OTLP exporter,
   and an exporter with a sampler.
2. Without an exporter the cost has to be close to nothing. Change the hot path until it is.
3. Tests, then the function, the adapters, the scaffold.
4. Docs and their generated carriers.
5. A generated project in production with a collector, also with `enabled: false`.
6. Independent review, fixes, merge into `next`.

## Gates

As for #3260: scoped check, lint, format and test for each touched package, `deno doc --lint`,
`publish:dry-run`, `arch:check`, `quality:scan`, `quality:cli`, `docs:copy`, `docs:accuracy`,
`docs:exports-drift`, the carrier checks, and the runtime tiers in CI.
