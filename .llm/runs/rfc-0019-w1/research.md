# W1 research, 2026-12-21

The read-only remote refs at 10:34 UTC were main `9cd73eeaafcd14cb9bad7bbb2cfabea0b1e6896a`
and next `adc57f3816bcaf1dfb9542cd93cc5bf5fc61fc37`. This wave targets next only.
[W0 research](../rfc-0019-w0/research.md) and the
[measured receipt](../rfc-0019-w0/reruns/48733c8531c5611d60513eaee41349df1039ae5ae1e3c0be851ef4997c16005c.json)
are in that squash. Its tree equals the independently reviewed `8db3b3c71`. Both stock drivers
allowed post-exit use of the raw object in W0. Keep every pool, driver and physical connection out
of the callback value. The W0 scoped port uses an ambient frame and a per-port owner, one current
frame per leased connection and a new callback identity, including for savepoints.

On next before changes, Deno 2.9.8 package check and doc lint passed. Node is 24.20.0.
The existing database manifest has 15 entries. The legacy root, `ports/database-client.ts`,
`ports/transaction-client.ts`, `commands.ts`, adapters and CLI callers must keep working through
the migration. Doctrine 06 assigns Archetype 2. AP-3 and AP-17 already have W9 closure gates.
The existing PostgreSQL normalizer handles quoted values. Reuse its dependency-free tokenizer
without routing through the existing MSSQL adapter, which overwrites duplicate keys.
The MySQL adapter parses URLs. Neither driver is needed to parse ADO.NET input.

The service clean-root snapshot and SDK read a Set of named probes keyed by
`Symbol.for('@netscript/async-context/active-store-probes')`. Register both independent stores
with that Set to avoid a service dependency cycle. Test a detached root and active stores using
the real symbol. The service owns verified principal extraction and root capture in W5.

## Pre-change checks and second review

The existing package suite passed 299 tests with six opt-in provider tests ignored. The package
dry run and architecture task exited zero. The architecture report contains existing warnings.
The root has 21 public symbols. Its count must stay unchanged. The existing eight names on
`/ports` leave room for the eleven kernel exports without crossing the 20-name limit.

A targeted README scan returned 13 dash findings and one version finding, matching the database
entry in `.llm/tools/docs/copy-baseline.json`. The targeted scan ignores that baseline.
`tests/check-task-coverage_test.ts` checks the manifest's literal compiler arguments.
`.llm/tools/generate-postgres-connection-template.ts` reads the shared tokenizer and both
PostgreSQL modules by path. Reusing the tokenizer unchanged keeps the CLI and database parsers
consistent without adding a dependency to the generated PostgreSQL template.
