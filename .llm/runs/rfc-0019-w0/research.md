# RFC 0019 W0 evidence and decisions

**Blocked on 2026-12-16.** Issue #2790, part of #2789. W1 requires authenticated Lane 8 inputs or an
accepted replacement run, five guarded comparisons, the offline matrix including any required
fallback, and independent PLAN-EVAL on the receipt and these decisions. The coordinator owns branch
protection and missing CI coverage for `next`.

## Scope and provenance

- The reviewed input for the Drizzle proposal is `next` at
  `e39d5eb60b90d7bbd59422ff5204988584f60179`, also the observed `origin/main`. RFC 0019's pinned
  0.0.10 source is `56e359733eb824bedc07c656d09ed11fee1586e4`. First commit
  `b339b6e74abdf6433da47d4768e8cca13740fe91` has that **next** parent and changes only doctrine 06,
  doctrine 10 and the debt registry. The six doctrine tests passed. W1 checks the narrow ports and
  composition root. W9 closes AP-17 and removes AP-3. Each new database member joins both doctrine
  tables when its manifest lands.
- All commands ran on CPU 0. The two evaluated commits, Git trees, fixture digests, exact commands
  and raw exits are indexed by [the blocked snapshot](verification-receipt.json). Each command hash
  addresses `raw/<sha256>.json`. The fixture [lock](fixtures/deno.lock) supplies dependency
  integrities. No root catalog, CLI, shared lock, workflow or version edit.
- The read-only companion's supplied commit `47538f705e862a155c77f638816332f05ae78c3a`, local HEAD
  `d2bd8c108652ae8bfb0bcde90434209bd608a6e6` and reachable path histories contain none of the four
  named files. [Inspection](companion.ts) records the missing entries, hashes the local bytes,
  compares DX and feature JSON with the summary, and checks the companion diagnostics against their
  receipts. The upstream record contains all four hashes. A separate private SHA-256 store retains
  the original bytes and the supporting reports and trials. No private measurements are included
  here.
- Independent replay used analyzer blob `b1d0107e965321f19e90487237836052315c92b6`. The private
  reanalysis digest is `132cd1929d8babb8cbc75bb5836e24f4497ea1adc422a956d441de218d927c91` (65 input
  hashes). All five archived analyses matched. Original revision and image identity remain unknown.
  Retire all four ceilings. All failed whole-run checks. The best ten seconds dropped 56 PG native
  QB and 701 MySQL iterations. The two other ceilings still had full-load HTTP failures. The passing
  PG steady trial's selected-window p99 was 13.76 ms and its full-load expected-response p99 was
  6.84 ms. Comparing those intervals would misstate tail behavior. S9's seven stored correctness
  results, two cold-start series, DX, compiler error counts, Kit pull/filter hazards, image sizes
  and Prisma 7/8 comparisons require provenance or a pinned rerun before citation. No speedup or
  memory claim survives this gate.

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
rolled back. This checks propagation, not real lock contention. Only a known rollback and
replay-safe work allow bounded whole-transaction retries of serialization failures or deadlocks.
Never retry a unique violation generically. A timeout or lost commit response requires inspecting
the receipt and durable effects before retry. Keep `db.tx.unknown_commit_outcome` non-retryable.
Restore the prior lock timeout on duplicate claims and enforce the finite transaction lifetime. A
rollback-only draft claim comparison (220 attempts each, prior timeout 137 ms) reduced the observed
claim from four statements to two excluding control, setup and verification. It cannot establish an
HTTP gain.

The following counts were recomputed from the companion's
`runs/2026-12-16-netscript-nestjs-profile/netscript-aspire-full.json` and
`runs/2026-12-16-drizzle-overhead/{drizzle,preview}-aspire-full.json`. Their two sibling REPORT
files describe one warm-up create, one sampled request per operation, worker stopped during SQL
attribution, then four audited writes including warm-up. The initial incomplete worker capture was
excluded. The Drizzle control combines isolation with BEGIN. A keyed creation still reads, sets and
restores its lock timeout.

| Web statements        | Released Prisma 7.10.1 | 0.0.11 with Drizzle | Combined preview |
| --------------------- | ---------------------: | ------------------: | ---------------: |
| Keyed create / replay |                 12 / 9 |              11 / 8 |           11 / 8 |
| Update / delete       |                  7 / 6 |               6 / 5 |            6 / 5 |
| Detail miss / hit     |                  2 / 1 |               2 / 1 |            2 / 1 |

The combined preview changes instrumentation, oRPC 2.0.0-beta.55 and Hono 5.0.3 as well as the
database. The PG18 `major-1cpu-checkpoint.json` has one counted trial per mode under `pending`. Each
had four 15 s warm-up windows at 64 connections. Raw passed 13 conformance checks and Batteries
passed 25 including replay/conflict/concurrent duplicates, commit with event, poison, worker death,
revocation, cache and trace correlation. Their separate 50 RPS checks counted 1.19 and 6.13
statements/request including control and polling. The 200 RPS 20 s steps each had 4,000 responses.
Batteries reconciled 1,008 writes exactly once. This screening cannot isolate a Drizzle CPU effect.
Smoke trials and the local keyed trace are excluded from ranking.

Reserve the guarded comparison for an approved slot. Freeze dataset, workload, concurrency, image
and revisions, run five distinct PG18 one-application-CPU trials, record warm-up and cache/policy
conditions, and keep full-window errors, drops, tail and peak RSS privately. Use paired medians in
W10 with throughput at least baseline, steady 50 RPS p99 at most 1.25 times baseline, and peak RSS
at most baseline. Include RLS, hooks, sanitized OTel, SDK caching and views. Require zero lost
commits, duplicate durable effects, cross-tenant reads and early WAL acknowledgements in
reconnect/refresh tests.

## Measured boundaries and fallbacks

- Deno 2.9.8, Drizzle ORM and Kit **1.0.0-rc.6**, Pulse 0.5.0, minipg 0.4.4. Both exact 1.0.0
  resolutions failed with package-not-found. Stable registry channels returned ORM 0.45.4 and Kit
  0.31.11. Hold stable promotion and repeat on GA. Kit CLI exports check, exportSql, generate, pull,
  push and up. Keep Kit in the control plane. Keep per-space schema filters, explicit approved
  extensions, normalized pull imports, annotated public exports and a dollar-quote-aware migration
  lexer until reverified.
- Aspire CLI 17.0.1 regenerated SDK 17.0.0 with PostgreSQL, MySQL, SQL Server and JavaScript
  integrations. The raw receipt holds their SHA-512 integrities and generated SDK SHA-256. The PG
  resource declares `withArgs(args: string[]): PostgresServerResourcePromise;` and
  `withPgWeb(options?: WithPgWebOptions): PostgresServerResourcePromise;`. Pass a single array for
  logical WAL and replication limits. Keep Studio explicit-start. The generated signature does not
  establish offline readiness.
- Fresh 2.3.3, plugin-vite 1.1.2, Vite 7.3.8, Preact 10.29.8, Zod 4.6.7, Playwright 1.63.0, Chromium
  153.0.8010.12. Production island closure at gzip level 9 includes each static and dynamic JS
  dependency once. Control 29,369 bytes, derived 115,099 (+85,730, 84 forbidden entries), emitted
  29,365 (−4, zero forbidden entries). All hydrated SSR and rejected lengths 1 and 13 while
  accepting 2 and 12. Select automatic pure-Zod `dto-emit` under the unchanged `@database/dto` alias
  on scaffold and schema changes. The isolated emitter exercises this schema only. Product wiring
  belongs to W2/W6. Keep W5 public contracts free of policy and runtime imports.
- Effect and @effect/sql-pg **4.2.0** are stable pins (registry stable 4.2.1). PG 18.6 ran on Linux
  x64 with one connection per pool, forced RLS, distinct principals and tenant role. Both native and
  `drizzle-orm/effect-postgres` returned the same typed tenant rows, rolled back 100 alternating
  cancellation/interruption writes each, refused escaped wrapper reads, and returned clean borrowers
  in under 2 s with zero used slots. Each path exported 102 metadata-only transaction spans with
  zero sentinels. This tests cancellation after the insert, wrapper lifetime and recording exporter,
  without proving in-flight socket cancellation or native driver redaction. W3 verifies those edges,
  execution-time fiber context, injected tracer with captureText false and a single physical bridge.
  Keep `/effect` preview and reject mixed sessions with `db.tx.context_mismatch`.
- MSSQL remains first-class. RC.6 with mssql 12.8.4 compiled QB joins and relational SQL including
  nested filtering and paging. No SQL Server execution or GA parity is claimed. Keep RQBv2 disabled
  with `db.capability.unsupported` and require QB/joins including auth. W7 repeats with SQL Server
  2022 and the exact GA driver, and tests each Better Auth provider or supplies a conformance-tested
  QB binding.
- The PG logical replication fixture observed relation, insert, update and delete in a single
  transaction. Embedded Pulse returned only tenant A. The HTTP router exposes POST subscribe, pull
  and load-more, and the registry rejected a Standard Schema without parse. Wrap validation and use
  Streams with the authorized proxy. Keep standalone polling disabled. W4 must prove snapshot/resume
  and durable delivery. Acknowledge only after every target reports delivered. Rejected, cancelled
  and unknown outcomes retain work. Deduplicate by generation, commit LSN and change ordinal and by
  (PK, LSN) within each projection. Fence tenant-scoped cache loads and writes with monotonic Redis
  generations. Discard stale results, forget local flights, bypass unavailable Redis and retain
  invalidations. Refresh dirty materialized views under a lock and publish only after commit.
  Native/serverless Turso and node-sqlite remain the intended paths. Gate PGlite on raw stream
  support, Turso WASM on a working runtime, and Bun on W7.
- Studio remains pending. The isolated harness requires digest-pinned Linux runner images via
  W0_POSTGRES, W0_MYSQL, W0_MSSQL and W0_SQLITE. Each supplies Node 22, npm, openssl, strace, an
  approved vendored Studio UI in /opt/studio, and the engine server/client in PATH (also pgweb on
  PG). SQL Server requires an appropriately licensed 2022 runner. The Dockerfile installs pinned
  drivers and Chromium during build. Each disposable run uses network none, an authenticated fixture
  or local file and server/browser request capture. Require HTTP 200 in 5 s, schema and row read and
  no external attempts. Use PgWeb provisionally for PG, withhold Studio elsewhere. Any failed lane
  requires a passing PgWeb read and disables failed non-PG lanes. No Docker command ran here.

## Exact Drizzle candidate order

Use `next-drizzle-v1` into `next`. Only reviewed integration content can qualify. The slash spelling
conflicts with the existing Git ref. [Draft #2987](https://github.com/rickylabs/netscript/pull/2987)
proposes the shared rules. There is no release authorization in this record.

The graph receipt derives all 46 publishable members and 385 public paths from this base, including
type edges and JSON exports. Its `currentOrder` is the observed topological order. Its
`candidateOrder` and `pins` are the W0 projection for the same base with the six planned Drizzle
members. Propose **0.1.0-alpha.1**, then **0.1.0-rc.1**, coordinated across that entire set. These
are exact planning pins, neither reserved nor published. Through OIDC place database before Drizzle
core, then dialect adapters before dependent plugins. Keep the existing Prisma MySQL dependency
while present. Follow actual SDK and plugin-core edges. **MCP must precede CLI**, correcting the RFC
sketch. CLI imports MCP root, /cli, /docs and SDK /auto-update. The deterministic tie break leaves
MCP then CLI last.

Recompute membership and all subpaths from the selected integration workspace after each change. A
synthetic Fresh runtime tests expansion and omission without importing another feature. Replaying
CLI 0.0.12-canary.3 in an empty workspace found 189 later canary.6 modules across nine packages both
unlocked and frozen. The emitted caret edge to auth-kv-oauth/providers illustrates the leak. Check
emitted requirements and actual module URLs independently. `graph.ts <exact-pin>` exercises both
graphs for all real public paths once an approved candidate exists. A future candidate, its reviewed
source SHA, independent acceptance and a matching published graph remain unverified.

## Reproduction and immutable handoff

Run from the repo root on CPU 0. Set W0_COMPANION to the read-only companion directory. Use the
[command list](commands.ts) directly or run
`deno run --frozen -A .llm/runs/rfc-0019-w0/capture.ts <id>` once per authorized case. The isolated
dependency lock and matching Playwright browser are required. The parent workspace warning is
expected. No capture command launches Studio unless named explicitly. The upstream command returns 1
while source provenance or guarded receipts are missing. Use W0_PRIVATE for a private content store,
W0_SOURCE and W0_BASELINE for SHA-256 manifest keys. [Baseline validation](baseline.ts) checks raw
file identities and distinct runs. For original recovery upstream validation compares each byte
stream with its Git object. A rerun needs the pinned baseline, source revision, images, command, raw
output and replacements.

Run `deno run --allow-read .llm/runs/rfc-0019-w0/verify-receipt.ts` to inspect the snapshot. Keep it
intact. A subsequent receipt lives at `reruns/<sha256>.json` with `original` set to the original
receipt digest. Pass the new digest, private store directory and separate review JSON path to the
same verifier. Review binds the measured receipt and research hashes, Git commit, reviewer,
decisions and a hashed report. The reviewer must independently authenticate provenance, review
identity and trust of private records. Local digest checks cannot authenticate an author. No review
was performed by the implementer.
