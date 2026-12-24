# Plan: the SQL statement on database spans in development (#3260)

Base: `next` at `27149e6b7`. Archetypes: `@netscript/database-drizzle` and `@netscript/telemetry` are
core packages, the five dialect packages are adapters, `@netscript/cli` is the generator.

## What exists

- `instrument()` builds a span with a fixed set of attributes. Every span goes through `prepare()`, so
  that is the one place for a new attribute.
- The dialect adapters know the statement in `dispatch()` and record a span only for a call with an
  operation name.
- A generated project passes no telemetry to its database. It has no database spans in any
  environment.
- The AppHost gives a process no sign that it runs locally. The existing checks in the repo treat a
  missing environment as development.

## Public surface

| Package | Addition | Reason |
| --- | --- | --- |
| `@netscript/telemetry/config` | `isDevelopmentRun()` | One rule with a positive sign. |
| `@netscript/database-drizzle/telemetry` | `DbTelemetryOptions.queryText?: boolean` | Turns the text off in development. It never turns it on elsewhere. |
| `@netscript/database-drizzle/telemetry` | `DbQueryScope.statement`, `DbQueryScope.dialect` | The adapter passes the raw text to the seam that cleans it. |
| `@netscript/database-drizzle/telemetry` | `developmentTelemetry()` | Spans for a generated project, `undefined` outside development. |
| `@netscript/database-drizzle/telemetry` | `DevelopmentTelemetryOptions`, `ObservedSpace`, `SpaceDialect` (type, also at the root) | The options of `developmentTelemetry()`, without a private type in the entry point. |
| `@netscript/database-drizzle/telemetry` | `DbInstrumentation.operation?()` | Names a statement that the caller did not name. Only `developmentTelemetry()` has it. |

## Rule for development

`NETSCRIPT_ENV` is `development`, and each of `DENO_ENV`, `NODE_ENV`, `ASPIRE_ENVIRONMENT`,
`DOTNET_ENVIRONMENT` and `ASPNETCORE_ENVIRONMENT` that is set says `development` too. A variable that the process may not read
counts as no. The generated AppHost sets `NETSCRIPT_ENV` on backends, and only in run mode with the
Aspire environment `Development`. `aspire publish` and `aspire deploy` run in publish mode.

The rule is read once, when the instrumentation is created.

## Cleaner

A tokenizer for each dialect. Each character belongs to a known token, or the statement sends no text.

- Literals (string, number, boolean, binary, dollar-quoted) become `?`. Placeholders stay.
- Comments become a space.
- A statement starts with a known command. Commands whose arguments can be bare words (`SET`, `EXEC`,
  `COPY`, `PRAGMA`) send no text.
- Text that two server settings read in two ways (a backslash before a quote) sends no text.
- SQLite and Turso can read a double-quoted word as a string. Its place decides: the text keeps a table,
  an alias, a name next to a dot, and a column of the one table that its query reads (`names.ts`).
- The text ends at 4,096 characters, at a token, with ` …`.

## Order

1. Tests, then the rule in `@netscript/telemetry`.
2. Tests, then the cleaner and `instrument()`.
3. Tests, then the five adapters.
4. Tests, then the scaffold and the AppHost helper.
5. Docs and their generated carriers.
6. A generated project with Aspire: one call, one span from the collector.
7. Independent review, fixes, merge into `next`.

## Gates

`F-CLI` golden files, scoped check, lint, format and test for each touched package, `deno doc --lint`
for the export maps, `publish:dry-run`, `arch:check`, `quality:gate`, `docs:copy`,
`check:agent-docs-prose`, `check:publish-assets`, and the runtime tiers in CI.

## Out of scope

- Database spans of a generated project in production. That is a product decision: #3263.
- `db.system.name` of an explicit `instrument()` for the other dialects: #3264.
