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
