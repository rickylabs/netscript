# RFC 0019 W0 evidence and decisions

**W0 decisions on 2026-12-21.** Issue #2790 belongs to #2789. W1 requires authenticated Lane 8
evidence, five guarded PG18 runs, the offline Studio matrix with any required fallback,
transaction handle containment and independent PLAN-EVAL. The [current selector](current.sha256)
identifies the receipt. Private verification now resolves the four regenerated Lane 8 artifacts
and all five guarded baseline runs. Use PgWeb for PostgreSQL. Disable Studio on all four
engines. The independent PLAN-EVAL must cover this plan and its exact measured receipt before W1.

## Scope and provenance

- The integration input is `next` at `77c38180e195715e2c2d96bcb61a9bbd34e6121d`.
  The observed `origin/main` was `9cd73eeaafcd14cb9bad7bbb2cfabea0b1e6896a`. Keep
  `e39d5eb60b90d7bbd59422ff5204988584f60179` as the original proposal's ancestry anchor.
  RFC 0019 pins NetScript 0.0.10 at `56e359733eb824bedc07c656d09ed11fee1586e4`.
  The first W0 commit `b339b6e74abdf6433da47d4768e8cca13740fe91` changed doctrine 06, doctrine
  10 and the debt registry. The six doctrine documentation tests and three doctrine tests passed.
  W1 checks the narrow ports and composition root. W9 closes AP-17 and removes AP-3. Add each
  database member to both doctrine tables when its manifest lands.
- Pull requests to `next` have CI and metadata workflows. A skipped draft job provides no
  execution evidence. The CI push filter still omits `next`.
- [The original blocked snapshot](verification-receipt.json) at
  `258b23c8c149250a85c3b3a4499434d525908923` retains its nine raw observations, including two
  superseded files. It mixed revisions and lacked command dependency digests. The verifier checks it
  against that commit for history only. New evidence uses one clean revision and a separate
  content-addressed receipt. No root catalog, CLI, shared lock, workflow or version edit.
- In the
  [read-only companion](https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/47538f705e862a155c77f638816332f05ae78c3a),
  the supplied commit and the pinned observation `d2bd8c108652ae8bfb0bcde90434209bd608a6e6` lack
  blobs for the four mandatory Lane 8 paths and all 14 supplementary paths.
  [The historical hash index](context.json) and private byte archive preserve both groups.
  [Inspection](companion.ts) checks path history and tree membership and can replay local checksum,
  claim aggregate, conformance and trial consistency checks. These local diagnostics cannot prove
  provenance. Supplementary reports, traces, claims and the combined preview checkpoint are excluded
  from accepted evidence, figures and decisions. Their recovery is optional.
- Independent replay used
  [the analyzer](https://github.com/rickylabs/laravel-framework-benchmarking-2026/blob/47538f705e862a155c77f638816332f05ae78c3a/harness/analyze.ts)
  at Git blob `b1d0107e965321f19e90487237836052315c92b6`. The private reanalysis digest is
  `132cd1929d8babb8cbc75bb5836e24f4497ea1adc422a956d441de218d927c91` (65 input hashes). All five
  archived analyses matched. Original revision and image identity remain unknown. Retire all four
  ceilings. All failed whole-run checks. The best ten seconds dropped 56 PG native QB and 701 MySQL
  iterations. The two other ceilings still had full-load HTTP failures. The passing PG steady
  trial's selected-window p99 was 13.76 ms and its full-load expected-response p99 was 6.84 ms.
  Comparing those intervals would misstate tail behavior. S9's seven stored correctness results, two
  cold-start series, DX, compiler error counts, Kit pull/filter hazards, image sizes and Prisma 7/8
  comparisons require provenance or a pinned rerun before citation. No speedup or memory claim
  survives this gate.

## What the controls establish

The loopback [protocol fixture](fixtures/upstreams/transactions.ts) runs two sequential SELECTs
through the raw Drizzle wire client, then the same SQL through Drizzle. Each produced two
statements, two observed client send bursts and two backend ReadyForQuery frames. The guarded
control wrapped them in BEGIN, SET LOCAL ROLE, set_config and COMMIT (six of each). Two independent
pipelined SELECTs produced two statements and two ready frames in one send burst. A burst means
client data since the last observed server data. TCP segmentation and coalescing can change this
proxy observation. SQL counts alone cannot establish round trips. Keep transaction queries
sequential on the checked-out connection. RC.6's transaction API must not assume batch support.

The server raised controlled 40001, 40P01 and 23505 after a write. Every callback ran once and
rolled back. The pool exposes the SQLSTATE directly. The ORM wraps it one level down in `cause`. The
fixture injects SQLSTATEs and cannot establish behavior under real contention. Only a known rollback
and replay-safe work allow bounded whole-transaction retries of serialization failures or deadlocks.
Never retry a unique violation generically. A timeout or lost commit response requires inspecting
the receipt and durable effects before retry. Keep `db.tx.unknown_commit_outcome` non-retryable.
Restore the prior lock timeout on duplicate claims and enforce the finite transaction lifetime.

The historic workflow profiles in `runs/2026-12-16-drizzle-overhead/` and
`runs/2026-12-16-netscript-nestjs-profile/` describe a worker-paused, warmed-up request trace. The
claim log groups statements and omits bind values. It cannot verify timeout restoration. Require a
direct binding and state check before using any such optimization. The
`pg18-matrix/major-1cpu-checkpoint.json` preview changes instrumentation, oRPC and Hono as well as
the database. Its pending trials cannot isolate Drizzle. Keep raw-driver, ORM-only and combined
scenarios separate, match transaction isolation, hooks and retry behavior, reconcile event delivery,
and check replay, conflict, concurrency, worker death, poison, revocation and cache isolation before
interpreting complete windows. No ranking or HTTP gain is established.

## Replacement Lane 8 inputs

The private rerun uses the pinned companion descendant, the 0.0.10 package sources and both
Drizzle RC.6 pins. Keep the exact application, database, builder, runtime, load and proxy image
identities with the executed scripts. Record all seven S9 cases, both 30-launch cold-start series,
the DX and feature results, the three default ceilings, native steady and the additional
node-postgres ceiling. The native QB ceiling triggered the conditional ramp. Retain the full
samples and failures. The generated summary and an independent report belong to this rerun.
They cannot authenticate the original December observations.

Treat the first run's failed schema-filter probe as a module resolution error. Its generated
schema lived outside the Node dependency tree. The later RLS and extension errors cannot
establish Kit behavior. Use the isolated filter reproduction below for that decision.
A separate retry used the same frozen probe with the temporary directory under its package.
The schema-scoped push succeeded, added the intended column and kept the other 20 tables.
Both table-filtered pushes failed. The RLS push tried to drop the sibling enum. Extension
generation omitted `CREATE EXTENSION`. Do not attribute working tenant queries or extension
reads to successful provisioning by Kit. The retry's private feature report has SHA-256
`9f4a33e7de3b08a074b9181d6e9b5325e851a98b37d6af210267f9e1b10a0cf5`.

The private driver results in the
[replacement receipt](reruns/2f82d7d0adf312a99a72fd332e7760d3a9889eed6235061a9242690a77c05869.json)
rechecked the Deno caveats. PGlite 0.3.16 read two rows on the legacy
path. The v1 Postgres path timed out after 2.5 seconds and reported missing
`execProtocolRawStream`. Turso WASM 0.8.4 failed on `worker.on`. Neither qualifies for promotion.
W7 must retest the target runtimes. The serverless and sync imports alone prove no remote behavior.

## Private measurement protocol

Use the companion's shared benchmark lock. Keep the source snapshot, workload, data, image
identities, logs and full requests in the private store. The raw-driver run and the guarded service
answer different questions. Never use a selected window or a single bare-driver pass to rank the
guarded implementations.

The guarded workload uses seven NetScript packages from the pinned 0.0.10 tree, Prisma 7.10.1 and
PostgreSQL 18. It reads a security-invoker view over forced RLS with separate migration, application
and replication principals. The service sets a local role and tenant inside each transaction.
Eight authenticated tenants exercise before and after hooks, sanitized SQL span export and a warm
SDK cache for the per-tenant header. Every response also reads 16 consecutive rows from the view.
The client checks every tenant, ID and amount. An unscoped application read must fail before and
after the cache warms.

The first pilot failed. Its snapshots crossed a proof response and an authorization refusal,
which each closed a span. Its short warm-up also exceeded the drift limit. A second trial with
longer windows passed conformance and still exceeded the limit. Exclude both. Each new block
accounts for both spans and requires unchanged SQL, cache, application and hook counters across
the refusal. Freeze the same conditioning period and warm-up windows for every pair.

Use one application CPU, four database CPUs and eight clients. After a fixed 60 seconds at
saturation, compare throughput across the first and second halves of four 30-second warm-up windows.
Reject absolute drift above the predeclared 15% limit. Measure a full 60 seconds at saturation and
60 seconds at 50 scheduled requests per second. Include queue delay, drain outstanding requests,
take the nearest-rank p99 and read peak process RSS from Linux VmHWM. Reject errors, drops,
conformance failures and mismatched inputs. Five fresh application and database instances supply the
W0 side of the comparison. W10 uses the same workload and policy for five matched pairs. Require
median throughput at least baseline, steady p99 at most 1.25 times baseline and peak RSS at most
baseline. CDC reconnect and refresh still require separate delivery and isolation proofs.

All five blocks in the final series met the unchanged drift limit with zero errors, drops or
cross-tenant responses. An independent trace replay reconciled the client schedule, sample counts,
hook and cache counters, high-water marks, throughput, nearest-rank latency and medians.
The manifest identifies every block by digest. The application workload, raw traces and timings
stay private. This establishes the baseline only. W10 must supply the corresponding Drizzle runs.

## Measured boundaries and fallbacks

- Deno 2.9.8, Drizzle ORM and Kit **1.0.0-rc.6**, Pulse 0.5.0, minipg 0.4.4. Both exact 1.0.0
  resolutions failed with package-not-found. Stable registry channels returned ORM 0.45.4 and Kit
  0.31.11. Hold stable promotion and repeat on GA. Kit CLI exports check, exportSql, generate, pull,
  push and up. Keep Kit in the control plane. Keep per-space schema filters, explicit approved
  extensions, normalized pull imports, annotated public exports and a dollar-quote-aware migration
  lexer until reverified.
- [Kit filter reproduction](fixtures/upstreams/kit-filters.ts) uses Node 24.20.0 and a disposable
  PG 18.6 cluster. A sibling table owns a column of type `public.priority_level`. With Kit RC.6,
  `push --tablesFilter=docs --schemaFilter=public --output=json --force` created `docs` and
  then attempted `DROP TYPE "priority_level"`. PostgreSQL refused the drop because the sibling
  depends on that type. Kit exited 1 and the new table remained. Never infer atomicity from the
  error. Export the named schema and its table, then scope the plan to that schema. The
  `--schemaFilter=isolated` control ran first, exited 0 and preserved the sibling and enum without
  creating `public.docs`. Refuse shared
  schema changes without ownership checks and explicit plan review. Keep forced push confined
  to disposable fixtures.
- Aspire CLI 17.0.2 regenerated SDK 17.0.2 with PostgreSQL, MySQL, SQL Server and JavaScript
  integrations. The raw receipt holds their SHA-512 integrities and generated SDK SHA-256. The PG
  resource declares `withArgs(args: string[]): PostgresServerResourcePromise;` and
  `withPgWeb(options?: WithPgWebOptions): PostgresServerResourcePromise;`. Pass a single array for
  logical WAL and replication limits. Keep PgWeb explicit-start. The generated signature does not
  establish offline readiness.
- The workspace Fresh 3 runtime, Vite 8.4.1, Preact 11.2.0, Zod 4.6.7, Playwright 1.63.0, Chromium
  153.0.8010.12. Production island closure at gzip level 9 includes each static and dynamic JS
  dependency once. Control 28,561 bytes, derived 111,277 (+82,716, 63 forbidden entries), emitted
  28,555 (−6, zero forbidden entries). All hydrated SSR and rejected lengths 1 and 13 while
  accepting 2 and 12. Select automatic pure-Zod `dto-emit` under the unchanged `@database/dto` alias
  on scaffold and schema changes. The fixture hand-emits a single name field with length bounds.
  Dates, decimals, enums and JSONB remain untested. Product wiring belongs to W2/W6. Keep W5 public
  contracts free of policy and runtime imports.
- Effect and @effect/sql-pg **4.2.0** are stable pins (registry stable 4.2.1). PG 18.6 ran on Linux
  x64 with one connection per pool, forced RLS, distinct principals and tenant role. Both native and
  `drizzle-orm/effect-postgres` returned the same typed tenant rows, rolled back 100 alternating
  cancellation/interruption writes each, refused escaped wrapper reads, and returned clean borrowers
  in under 2 s with zero used slots. **The direct escape control failed on both drivers.** Bypassing
  the guard after two commits and 100 rollbacks denied every tenant-table read, yet every raw
  transaction handle could still run `SELECT 1`. Keep these raw limitations visible on partial runs.
  Never expose raw transaction handles. The wrapper alone cannot qualify the scoped adapter.
- Each driver exports 102 sanitized fixture transaction spans. The native pool also uses the RC.6
  `otel` plugin with `captureText: false` and an injected tracer. A server error containing a tenant
  sentinel reaches both the exception callback and the status message. The probe checks the
  raw span name, attribute names and values before filtering. The tracer passes only the database
  system and status code to the exporter. The probe scans the resulting spans for leaks.
  Disabling SQL capture alone offers no error redaction guarantee. Effect telemetry remains
  wrapper-only. Cancellation occurs between statements. In-flight socket cancellation, fiber context
  and the physical bridge remain W3 verification. Keep `/effect` preview and reject mixed sessions
  with `db.tx.context_mismatch`.
- On a disposable SQL Server 2022 Developer instance, RC.6 with `mssql` 12.8.4 compiled and
  executed the join and both relational queries. The join returned four rows. After filtering out
  author 1 and skipping one author, `findMany` returned author 3 with posts 31 and 32. The first
  match was author 2 with post 21. The [comparison](fixtures/mssql-rqb/compare.ts) checks the
  server major version and compares both nested results against the ordered join before commit.
  The live preview uses Node 22, the Studio npm lock and a separate network-isolated container.
  The exact `1.0.0` resolver still failed. Keep RQBv2 disabled with
  `db.capability.unsupported` and require QB/joins including auth. W7 repeats with SQL Server
  2022 and the exact GA driver, and tests each Better Auth provider or supplies a conformance-tested
  QB binding.
- The PG logical replication fixture observed relation, insert, update and delete in a single
  transaction. Embedded Pulse returned only tenant A. The HTTP router probe inspects route
  declarations on a stub with Hono 4.13.23. It does not execute a request or test the combined
  preview. The router declares POST subscribe, pull and load-more, and the registry rejected a
  Standard Schema without parse. Wrap validation and use Streams with the authorized proxy. Keep
  standalone polling disabled. W4 must prove snapshot/resume and durable delivery. Acknowledge only
  after every target reports delivered. Rejected, cancelled and unknown outcomes retain work.
  Deduplicate by generation, commit LSN and change ordinal and by (PK, LSN) within each projection.
  Fence tenant-scoped cache loads and writes with monotonic Redis generations. Discard stale
  results, forget local flights, bypass unavailable Redis and retain invalidations. Refresh dirty
  materialized views under a lock and publish only after commit. Native/serverless Turso and
  node-sqlite remain the intended paths. Gate PGlite on raw stream support, Turso WASM on a working
  runtime, and Bun on W7.

## Offline database tools

Select `.withPgWeb()` for PostgreSQL. Keep Studio disabled on PostgreSQL, MySQL, SQL Server and
SQLite until a new run qualifies each engine. These results cover the tools in the isolated
[fixture](fixtures/studio/offline.mjs). W6 must still wire and verify the generated AppHost.

- The approved images intentionally lack a vendored UI. Kit 1.0.0-rc.6 installed no HTML entry
  point. On PostgreSQL 18.7, MySQL 8.0.46 and SQLite, the trace showed Node binding the local
  backend on 127.0.0.1 port 4983. Kit advertised `https://local.drizzle.studio`. Chromium
  attempted that URL and the offline route blocked it before fetching any content. Each attempt
  produced no HTTP response, visible schema or Studio row. No proprietary UI was copied.
- On SQL Server 2022, Kit exited 1 with `You can't use 'studio' command with MsSql dialect yet`.
  There was no listener or advertised page. The trace and the exact CLI diagnostic must agree.
  The fixture itself must exit successfully after verifying the refusal.
- PgWeb 0.17.0 on the same PostgreSQL image passed a separate fresh challenge over loopback.
  Chromium saw HTTP 200 and the schema within five seconds, then read the authenticated row.
  The trace showed the listener on 8081 and the connection to PostgreSQL on 5432. Neither side
  attempted an external request. The raw observation records the time and both request lists.

Supply digest-pinned Linux runner references in W0_POSTGRES, W0_MYSQL, W0_MSSQL and W0_SQLITE.
The MSSQL comparison also requires W0_MSSQL. Use a licensed SQL Server 2022 runner. Supply Node
22, npm, openssl, strace, each engine and client, and pgweb on PostgreSQL. Build with the isolated
npm lock and Playwright Chromium. Run every trial with `--network none` after building. Each
database client must first retrieve a fresh random row. The MySQL trial also reads the row with
`drizzle-orm/mysql2`. The harness passes the challenge on file descriptor 3. Only the visible
browser row counts toward the UI gate. Compare digests and reject replay across trials.

With an approved UI under `/opt/studio`, serve only the hashed bytes and require HTTP 200 with a
visible schema within five seconds of launch, a matching read and zero external attempts. Require
a successful traced tool launch and listener, including for SQLite. For a server read also require
a loopback connection on the engine port. A missing runner, malformed UI tree, failed seed,
unrecognized diagnostic, incomplete trace or failed fallback leaves the matrix inconclusive.
Absence of the UI alone cannot select a fallback. The pinned Kit failure paths can only record
unsuccessful Studio lanes.

## Exact Drizzle candidate order

Use `next-drizzle-v1` into `next`. Only reviewed integration content can qualify. The slash spelling
conflicts with the existing Git ref. [Draft #2987](https://github.com/rickylabs/netscript/pull/2987)
proposes the shared rules. There is no release authorization in this record.

The original graph had 46 members and 385 paths. The integration check pins packages, plugins, apps,
examples, toolchain pins, root manifest and lock to `next` at `77c38180e195715e2c2d96bcb61a9bbd34e6121d`.
This revision has 48 publishable members and 423 public paths, including
type edges and JSON exports. Its `currentOrder` is the observed topological order. Its
`candidateOrder` and `pins` are the W0 projection for the same base with the six planned Drizzle
members. Propose **0.1.0-alpha.1**, then **0.1.0-rc.1**, coordinated across that entire set. These
are exact planning pins, neither reserved nor published. Through OIDC place database before Drizzle
core, then dialect adapters before dependent plugins. Keep the existing Prisma MySQL dependency
while present. Follow actual SDK and plugin-core edges. **MCP must precede CLI**, correcting the RFC
sketch. CLI imports MCP root, /cli, /docs and SDK /auto-update. The deterministic tie break leaves
MCP then CLI last. The overlay conservatively schedules adapters before service, auth-better-auth
and CLI as well as dependent plugins. Inspect actual edges again once these packages exist.

Recompute membership and all subpaths from the selected integration workspace after each change.
The original base still anchors historical receipts. The new graph records the integration commit
separately. Updating it requires a new clean capture of every probe. Both unlocked and frozen
CLI 0.0.12-canary.3 controls resolved 191 modules at 0.0.12 in the integration preflight. The
emitted caret edge to auth-kv-oauth/providers illustrates the leak. Check emitted requirements and
actual module URLs independently. `graph.ts <exact-pin>` exercises both graphs for the standalone
CLI and all real public paths in separate temporary workspaces with zero minimum dependency age once
an approved candidate exists. Conditional and wildcard exports fail closed pending explicit
expansion. A future candidate, its reviewed source SHA, independent acceptance and a matching
published graph remain unverified.

## Local SQLite and Turso transactions

The [local probe](fixtures/upstreams/local.ts) uses two private in-memory databases. Each commits
the first and last row around an intentionally failed savepoint, then rolls back another outer
transaction. Each failing scope must see its insert before rollback. The final read must return
exactly the two committed rows. Use synchronous callbacks and `.run()` with
`drizzle-orm/node-sqlite`. Its RC.6 driver commits when the callback returns. Use awaited callbacks
with `drizzle-orm/tursodatabase/database` and `@tursodatabase/database@0.8.4`. This check covers
local rollback only. The separate SQLite Studio trial cannot prove handle lifetime or Turso sync.

Use an executable temporary filesystem for the upstream command. The native Turso library loads
from the isolated fixture install. On a `noexec` mount the binding failed to load. The same pin
worked on the project host's executable temporary filesystem. Keep the frozen cache and tmpfs
instructions below for the three PostgreSQL commands.

## Scoped execution and transaction-only recapture

The W0 command set now requires [scoped execution](verify-scoped.ts) alongside stock parity and
protocol observations. The [new working fixture](fixtures/scoped/port.ts) derives from the sealed
executor on `8d6d6d0f092ecc69d8fe00a2507341459b2775b6`. It reuses its real builder dispatch,
original server-log checks and full transcript oracle. The snapshot binds those imports and the
earlier loopback relay and raw controls. Keep all sealed experiments and raw observations intact.

A private binding ties each handle to a transaction, port, driver, tenant and active savepoint.
Drizzle dispatch checks the binding at execution. The fixture reruns all 626 retained refusal
cases, then 20 additional cases covering mixed drivers, foreign handles and ports, concurrent work,
competing savepoints, caught constraint errors and deferred or detached work. No refused call may
issue SQL. A caught unique violation must still roll back its savepoint. Both stock transactions
and escaped builders can still execute after exit. The scoped experiment cannot clear either
raw-handle blocker on a partial receipt.

The selected candidate is **transaction-port-only**. Only `transaction<T>` may begin, nest or
finish a transaction. Application code gets an opaque frame and guarded query builders. It never
gets a raw transaction, pool, connection or driver. Both binding creation and execution require the
current live frame. The native RC.6 proxy already rejects direct `.transaction()` with a generic
unsupported error before SQL. Remove the method from the query type and explicitly refuse it on
both the database and session with `db.tx.context_mismatch`, independently of allowed SQL.

The [parity command](effect-parity_test.ts) now also runs the [scoped probe](fixtures/scoped/parity.ts).
The earlier 104 ordinary checkouts remain a separate reuse control. Each driver runs 100 new
alternating owners on one max-one pool. Read the inserted row, role and local setting via typed
Drizzle projections. Confirm the exact active advisory-lock wait and queue the opposite tenant
before aborting the native signal or interrupting the Effect fiber. Require PostgreSQL's
user-request 57014 and the failed statement, nonretryable cancellation even after the callback
catches the error, backend retirement and zero durable writes. A thrown callback separately
requires explicit ROLLBACK. The 2 s deadline spans queue entry through the next borrower's
release. Check the pre-BEGIN role and empty tenant, both reads around stale work, one live
replacement backend and zero busy or pending slots. Require zero server bytes for every refusal,
including retained typed builders before release and during the other tenant's callback.

The recording exporter observes guarded query dispatch and transaction spans on both paths.
Validate metadata, errors, links, events and resource fields before retaining names and status
codes. This measures fixture instrumentation only. Each admitted transaction adds one checkout
state SELECT, BEGIN, SET LOCAL ROLE and local set_config. Normal completion adds COMMIT or
ROLLBACK. Interrupted work discards the connection without terminal SQL. The exact transcripts
count SQL statements, not protocol exchanges or performance. The two distinct observations per
driver are stored once with a lossless ordered index and an elapsed time for every trial. The
[oracle](parity-thresholds.ts) checks the entire observations, alternation, deadlines and maximum.
The earlier ordinary-borrow receipt
`59406a7145cd83c8888d833b02cc39c6a7dd5ca683e56b69ec35fad57d7ba1de` remains archived.

The native reservation cannot cancel an individual pending connect. Cancel the caller promptly,
return an eventual clean lease unused, and classify actual pool expiry as retryable
`db.connection.timeout`. Both drivers must preserve the clean PID and skip the queued callback.
For native retirement failure, the probe injects a rejection before client close on an actual
max-one pool with a waiting borrower. Quarantine the entire generation, close it with a deadline
and retry only the unfulfilled checkout after confirmed shutdown. A failed shutdown leaves that
pool unavailable. No application callback is replayed. General multi-connection pool replacement
and simultaneous driver and pool close failures still require a design decision. On injected
Effect invalidation failure, quarantine the whole generation before unpinning. An existing waiter
and a new caller must both fail before issuing SQL. Close the pool to remove the uncertain backend.
Automatic Effect pool replacement and real transport faults during invalidation remain unproven.

A disposable deferred trigger holds COMMIT on an advisory lock. The observer requires the exact
runtime PID and active COMMIT wait before caller abort. In one case the disposable administrator
also sends PostgreSQL cancellation to that backend. Only a confirmed user-request 57014 with no
persisted row establishes that cancellation. Acknowledgement preserves success. A relay that
withholds the successful reply leaves a nonretryable unknown outcome and one durable row. The
separate deferred 23505 proves a known rejection. Caller abort alone cannot decide the outcome of
a sent COMMIT. The administrator is test instrumentation. No production cancellation privilege is
assumed.

This uses the Drizzle pg-proxy callback over a reserved native client and an EffectPgDatabase
with a custom PgEffectSession over PgPool.reserve/invalidate. The repository authorizes fixed
statement shapes. Accepting those hooks, error mapping beyond the tested SQLSTATEs, generic SQL,
raw metadata, concurrent fibers, streams, batches, parallel dispatch and other dialects remain
outside this evidence. Logs count statements and observed failures. No performance inference follows.

The v3 transaction-only receipt is always blocked. It verifies fresh `effect`, `transactions` and
`scoped` outputs from one clean revision and records null plus explicit pending IDs for every
other command. The prior full snapshot
`00283c4decf1c6ffcabf25881e787c73da675ec65cf7fb446a5c36389ca8b084` supplies historical blockers
only. It cannot supply current passes. The full command set needs a new capture on one reviewed
revision before any independent acceptance. A transaction-only receipt rejects approval outright.
A full receipt must still reproduce the two stock escape controls and all scoped, parity and wire
checks. Only the defended design can qualify for measurement. Measurement still requires all
other gates and conveys no approval. Independent PLAN-EVAL must explicitly record
`transactionBoundaryAccepted` as `transaction-port-only` and name that decision in its report.

From the clean fixture source revision, when private correctness probes are permitted, use CPU 0,
Linux x64, Deno 2.9.8, a populated frozen fixture cache and tmpfs. No Docker or build is implicit
in these three commands. Commit only the newly created raw records, receipt and selector afterward.

```bash
set -e
export TMPDIR=/ephemeral/tmp
w=.llm/runs/rfc-0019-w0
records=$(mktemp)
for id in effect transactions scoped; do
  taskset -c 0 deno run --frozen -A "$w/capture.ts" "$id" >>"$records"
done
taskset -c 0 deno run --frozen -A "$w/assemble.ts" "$records" --transactions-only
```

On the resulting clean evidence revision, run
`taskset -c 0 deno run --frozen -A .llm/runs/rfc-0019-w0/replay-scoped.ts` with the same tmpfs.
It checks the complete scoped output and reruns both parity paths. The defended comparison
excludes elapsed times only after each run independently satisfies the deadline. The main verifier
must still exit 1 for a transaction-only capture. Its six blockers include both raw handles.

## CI and historical verification

The root shard runner passes explicit files to Deno. Directly passing the nested research tests
applied the workspace's declaration settings to the archived driver prototypes. The W0 test
selector keeps the top-level tests in those shards. The [fixture test](fixture_test.ts) discovers
every tracked nested test and runs all eight modules with the separate frozen fixture graph.
The Effect tests prepare that graph before running the two cached-only PostgreSQL probes.

A shallow merge checkout or a later squash lacks the original research branch ancestry. Such a
checkout must verify the archived Git blobs, command digests and identities and prove the live
verifier rejects the missing history. Keep the reviewed PR head for the full acceptance replay.
A complete checkout of the evidence branch must still pass every Git and private-store check.

## Reproduction and immutable handoff

From the repo root on CPU 0, set W0_COMPANION to the read-only companion checkout. Use the
[command list](commands.ts) or run `deno run --frozen -A .llm/runs/rfc-0019-w0/capture.ts <id>` for
one authorized case. Use Aspire CLI 17.0.2, Node 24.20.0, the isolated Deno lock and the
matching Playwright browser. The browser builder runs from the integrated Fresh workspace with
its frozen root lock. Use executable temporary storage for the browser and upstream fixtures. Each
capture checks the entire checkout before and after execution. Only new hash-matching raw JSON files
may be untracked. Every command digest covers argv, workspace Git trees, tools, manifests, locks,
doctrine, research and all fixture bytes. Any change invalidates all nine captures.
Each Deno driver probe runs in a fresh copy of tracked fixture files with its own
frozen install. Accumulate stdout in a private NDJSON file outside the checkout. Run
`deno run --frozen -A .llm/runs/rfc-0019-w0/assemble.ts <ndjson>` and commit the new raw files,
`reruns/<sha256>.json` and `current.sha256` separately. Never overwrite the original.

Set W0_CHECK_CONTEXT=1 only to recheck optional local files against the historical hashes. An
upstream exit of 1 records missing required evidence. Use W0_PRIVATE for the private store and
W0_SOURCE and W0_BASELINE for manifest keys. [Private verification](baseline.ts) checks original Git
bytes or a Lane 8 rerun descending from the pinned companion commit. Bind the raw rerun to
the command, baseline and three distinct `sha256:` image digests for the application, PostgreSQL
and MySQL. Each guarded block needs distinct raw JSON and run IDs. The private raw full-window
record must match the summary exactly except for its own hash. Freeze positive measurement
duration in seconds (`durationSeconds`) and an absolute warm-up drift limit
(`maxWarmupDriftPct`, from 0 up to but excluding 100) before starting. Match these across
all five runs along with dataset, workload, clients, warm-up duration and window count,
application and PG18 image digests. The exact policy records cold or warm cache, RLS, hooks,
views, enabled SDK caching and sanitized OTel. Reject drift outside the declared bound, drops,
errors and failed conformance. Keep private results outside the public receipt.

Use `deno run --allow-read .llm/runs/rfc-0019-w0/verify-receipt.ts` for offline inspection. Add
`--allow-run=git` before the script to verify Git objects, cleanliness and ancestry, which are
mandatory for acceptance. Offline inspection lists private inputs as unverified. A review cannot
use that inspection path. Pass `original` for the historical snapshot. For a measured rerun, pass
the digest, private store, separate review JSON path (or `-`) and companion root. The reviewed
commit must contain the same receipt and raw files. An independent PLAN-EVAL must bind the receipt
and research hashes, reviewed commit, reviewer, decisions and a hashed report. The reviewer must
authenticate the private records and identity. The interim static challenge is not PLAN-EVAL.

The initial negative controls reproduced dirty capture, forged evaluated metadata, accepted
dependency resolution errors, incomparable private blocks and unchecked supplementary drift. The
isolated tests also exercise missing Studio assets, denial of external requests, HTTP status,
readiness deadlines, crash handling and failure of the mandatory PgWeb fallback.
