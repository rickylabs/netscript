# W1 evidence

The first independent plan review requested named slices and gates, a public surface budget,
issuer and probe semantics, dialect settings and an explicit JSR audit. The initial plan was
committed before any implementation. During the review I drafted the error contract, README
and manifest too early. I moved that uncommitted draft to temporary storage and restored a
clean checkout before revising the plan. No implementation changes entered the first review.

## Design checkpoint

- **Public surface.** The [export table](plan.md#export-map-and-compiler-coverage) adds five
  mapped entries. The root stays unchanged. The existing ports entry gains eleven names.
- **Vocabulary.** An issuer owns transaction frames. A checkout binds one physical connection
  to a root. A frame is the live authority of one callback. A handle identifies that frame
  without providing access to the connection.
- **Ports.** DbConnectionPort, TransactionPort, DbHealthPort, MigrationPort, SeedPort, DbCdcPort
  and DbTelemetryPort are independent contracts. The server runtime owns trusted scope binding.
- **Constants.** TX_BRAND marks the type. The issuer verifies object identity separately.
  The active probe registry uses the RFC 0011 symbol. The browser contract fixes the database
  code set, response status, retry behavior and next action.
- **Commit slices.** Follow the [ordered commits and proofs](plan.md#ordered-commits-and-proof)
  for contracts, runtime scopes, connection settings and consumer verification, in that order.
- **Deferred scope.** W3 owns the physical protocol. W4 through W7 own consumers and wiring.
  Prisma removal waits for W9 so intermediate states can still scaffold existing applications.
- **Contributor path.** Start with `packages/database/ports/mod.ts` for the narrow contract.
  Choose the smallest port a caller needs and keep driver types in a separate adapter.

The second independent review accepted the architecture but found missing details in the checks
and file list. The revised plan requires resolving all 14 copy findings, explicitly checking
each mapped source, avoiding an unexported barrel and testing the shared tokenizer and CLI.
See the [owner decision](decision.md) for the two failed reviews and the next authorization.

## Baseline verification on 2026-12-21

On the unchanged database package, 214 focused tests passed. The selection contained six
CLI PostgreSQL template checks, one manifest coverage check and 207 connection-string checks.
The maintained CLI template renderer produced exactly the checked-in file. The five planned
exports are distinct from each other and the existing 15 entries. Their paths fit the current
publish allowlist. These checks cover existing behavior and the plan. W1 still needs all
checks on the implementation.

## Implementation and drift on 2026-12-21

The [independent plan review](plan-eval.md) passed at `8e2d307cc`. All implementation
commits follow that approval. The draft PR opened after local implementation checks, later
than the harness's first-commit checkpoint. The branch preserves the original planning history.

- `792ad53e4` adds the browser entry point, seven ports, shared operation types and examples.
  The root entry point, Prisma adapters and command contracts stay intact through W1.
- `d36551852` scopes transaction authority to the issuer, checkout, identity and current callback.
  Failed, cancelled and orphaned callbacks revoke authority. A real service async-root check
  detected both named probes, detached both stores, then restored the caller's handle.
- `158515533` adds the two server settings parsers and completes compiler coverage for all 20
  exports. Both reuse the existing tokenizer. The PostgreSQL implementation and generated CLI
  template stayed byte-identical to next.
- `0e300956b` addresses strict documentation lint and rejects non-array, duplicate and empty
  space lists. Isolated documentation treated sibling operation types as private. The ports
  entry therefore exports a type-only `DbOperations` namespace. This brings it to 20 names
  instead of the planned 19, verified with `deno doc --json packages/database/ports/mod.ts`.
  The direct type imports from `/ports/operations` remain available. A failed connection probe
  reports one of the two connection codes. A type assertion checks the codes against the public
  error union. The contracts entry exposes `DbRpcCode` and the runtime exposes the handle and
  brand as types. No sibling exception was needed for the documentation check.
- Integration from `next` at `af26b2dce` regenerated the CLI export index, MCP export corpus
  and Aspire mention inventory. That sorted inventory includes the archival RFC 0028 row from
  the incoming branch. No root manifest, lockfile, benchmark question, RFC or workflow changed.
- `94907f72f` keeps the operations module explicitly ESM after Node strips its types. Without
  the empty export, Node returned CommonJS namespace keys. Node still warns about detecting
  the module type for local TypeScript sources in the existing package.

## Verification

The following package checks passed at `94907f72f`. Counts overlap across focused suites.

| Check | Observed result |
| --- | --- |
| Database check, tests and browser commands in the [gate matrix](plan.md#gate-matrix) | 20 entry points checked, 316 tests passed with six opt-in cases skipped, three browser tests passed separately |
| Parser, compiler coverage, PostgreSQL and CLI template tests | 219 passed |
| `deno info --json --no-config --no-lock` on the six new or extended entry points | No ORM or driver. Only the runtime reaches `node:async_hooks`. The browser graph has two local modules. |
| Package TypeScript lint and formatting wrappers | Both passed |
| Strict `doc:lint` and member `publish:dry-run` | All 20 individual checks and the combined check passed. All mapped sources shipped in the simulation, no tests or slow types. |
| `arch:check` | Zero database failures. The same eight warnings and one informational item as the unchanged package. |
| `docs:copy`, the targeted README check and `docs:links` | No baseline increase. README 14 to zero. 112 documents with zero broken links, anchors or orphans. |
| MCP export corpus, publish assets, CLI barrel and Aspire version parity checks | All passed |
| Deno 2.9.8 mapped imports and Node 22.24.0 and 24.20.0 source ESM imports | All six modules loaded. Error mapping, quoted passwords, TLS, nested frames, copy refusal, abort and expiry passed. |

The six opt-in cases ran separately on PostgreSQL 18.6. The Docker integration file passed
both the 29-slot budget test and the cold adapter connection test. The maintained
`.llm/tools/command-postgres-conformance.sh` passed with an isolated Unix socket, the
embedded server and PostgreSQL client tools. It exercised fresh and adopted saga schemas,
command and relay clients on recovery and legacy schemas, Prisma span attribution and saga
consumers. These checks cover existing Prisma behavior. Drizzle wire conformance belongs
to W3 and its concurrent SQL attribution proof belongs to W5.

The full CLI runtime suite started on `94907f72f`. Its verdict, independent implementation
review, hosted CI and thread checks belong on the PR before merge.

## Hosted checks and reference repair

The [independent implementation review](https://github.com/rickylabs/netscript/pull/3194)
passed on `d3685f1d8`. The full local CLI run exited zero on `94907f72f` with 125 passes,
zero failures and zero skips including `cleanup.aspire-stop`. The PR checklist stayed open
until the run finished. The thread, migration and close gates then passed locally.

Hosted CI caught two omissions in the local gate list. The README introduction was 313 bytes
against a 250-byte JSR limit. The database reference omitted the five new subpaths. Shortened
the introduction and documented browser errors, narrow ports, transaction lifetime and both
new parsers. Regenerated the shipped docs bundle and its publish manifest. Only the database
page and its listing changed inside the bundle. The tagline check passed on all 49 packages
and plugins. Both edited documents had zero copy findings. Export drift, snippets, accuracy,
site build, 54,083 links across 405 pages, caveats, source format tests, the package dry run
and generated asset checks passed. Any updated PR head requires independent verification.
