# RFC 0019 W7 Drift Log (`#2797`)

Tracked divergences from the RFC 0019 W7 specification, recorded explicitly per Operating Rule #5:

1. **PGlite adapter (`@netscript/database-drizzle-pglite`) remains gated (not created in W7):**
   - RFC 0019 W7 specifies creating `packages/database-drizzle-pglite/` *conditionally* ("Enable RQBv2 and PGlite only with passing capability probes").
   - Live probe on `@electric-sql/pglite@0.4.3` with `drizzle-orm@1.0.0-rc.6/postgres/pglite` failed `db.transaction(...)` with `TypeError: s is not a function` at `chunk-HDIMFN25.js:513:30`, and `@electric-sql/pglite@0.6.4` falls inside Deno's `minimumDependencyAge` window (`2026-12-21`).
   - PGlite therefore remains refused with `DbError('db.capability.unsupported')` until an upstream stream/transaction fix passes the capability probe.

2. **MSSQL `RQBv2` remains gated (not enabled in W7):**
   - `drizzle-orm@1.0.0` GA is not yet published on npm (`rc: 1.0.0-rc.6`).
   - Per RFC 0019 §9 and W7's falsifiable threshold, MSSQL `RQBv2` (`db.query.*`) remains refused with `DbError('db.capability.unsupported')` (fallback `QB/joins`), while QB/joins, migrations, seeding, `mssqlView`, and all 4 plugins (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) are first-class and live-verified against SQL Server 2022.

3. **`drizzle-seed` omitted from new adapter runtime dependencies:**
   - RFC 0019 §1 table mentions `drizzle-seed` alongside dialect drivers. On npm, `drizzle-seed` has no `1.0.0-rc.6` release (`rc` tag is `1.0.0-rc.5` vs pinned `drizzle-orm@1.0.0-rc.6`).
   - Consistent with W3 (`@netscript/database-drizzle-postgres`) and W6 (`AutoSeed` deterministic `__ns_seeds` ledger), the 4 new dialect packages avoid pulling a mismatched `drizzle-seed` RC into runtime closures and use deterministic transactional seeding through `defineDatabase` + `__ns_seeds`.

4. **Turso Drizzle Local import path:**
   - `drizzle-orm@1.0.0-rc.6/tursodatabase` does not export `drizzle(...)`; `drizzle(...)` is exported from `drizzle-orm/tursodatabase/database`, and `@tursodatabase/database@0.8.4` requires explicit `await db.connect()` before executing SQL. `@netscript/database-drizzle-turso` encapsulates both details behind `turso({ mode: 'local', ... })`.
