# Turso Drizzle adapter architecture

This package follows Archetype #2 for integrations.

`@netscript/database-drizzle-turso` connects NetScript spaces to Turso across three explicit runtime
modes (`Local`, `Sync`, and `External`) using lazy per-mode driver imports behind
`drizzle-orm/sqlite-proxy` (`SqliteRemoteDatabase`).

## Layer boundaries

- `src/domain/`: pure capability descriptors, mode/policy types, identifier validation, connection
  parsing, WASM refusal, and sanitized `DbError` mapping. Imports no ORM, driver, or I/O modules.
- `src/ports/`: narrow adapter-internal connection and sync ports. Imports `domain/` and
  `@netscript/database` only.
- `src/application/`: target/space composition root, serialized transaction and savepoint
  coordinator, `TursoSyncHandle` exposure, and lifetime-fenced `unwrapDrizzle`. Imports `domain/`,
  `ports/`, `@netscript/database`, and `@netscript/database-drizzle` only.
- `src/adapters/`: lazy dynamic loaders for `@tursodatabase/database` (`Local`),
  `@tursodatabase/sync` (`Sync`), and `@tursodatabase/serverless` (`External`), guarded
  `drizzle-orm/sqlite-proxy` bridge, and mode-aware `TursoMigrationStore`.
- `src/{migrations,testing}/`: 1:1 public subpath modules. `drizzle-kit` and `effect` never appear
  in any subpath.

## Mode isolation

- `External` never loads native N-API bindings and executes under `--deny-ffi`.
- File-backed `Local` targets default to `experimental: ['multiprocess_wal']` and
  `PRAGMA busy_timeout = 5000` for safe multi-process coordination.
- `Sync` migrations require remote primary reachability (`pull` -> DDL -> `push`) and fail closed
  with `db.connection.unavailable` while offline.
