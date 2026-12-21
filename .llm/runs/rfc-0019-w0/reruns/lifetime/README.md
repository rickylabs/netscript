# W0 transaction lifetime and connection retirement

This independent #2790 supplement tests a possible boundary for RFC 0019 on PostgreSQL 18.6, Drizzle
ORM 1.0.0-rc.6 and Effect / @effect/sql-pg 4.2.0. Preserve the six blockers on the main receipt and
the earlier containment observation. This experiment changes no adapter contract or production code
and cannot authorize W1.

## Decision under test

Reserve one physical session. Expose only fixed terminal operations through a frozen object with no
prototype. Bind tenant and insert ID privately. Copy read results into a frozen list of numbers.
Only literal commit and rollback decisions are accepted. Exceptions and invalid results cannot
return a transaction, a builder, a row object or a driver error to the caller. Revoke before
transaction control and drain any pending operation. On abort or uncertain protocol state retire the
session before admitting another borrower. Never retry the callback.

- Native uses a one-connection Drizzle pool. Drizzle builds the reads and inserts. The checked-out
  client executes compiled SQL with an AbortSignal and awaits cancelSettled. Explicit transaction
  control keeps a missing rollback acknowledgement observable. On discard the fixture ends the
  client before release and checks both idle and total pool size.
- Effect uses a dedicated Pg.makeClient and a private ManagedRuntime for one session. The callback
  runs without the PostgreSQL service. Effect operations check the lease when executed. The SQL
  runtime receives cancellation and is disposed on discard. This proves a one-slot design only. A
  shared Effect pool has no demonstrated equivalent here.
- The controller sees the actual command tag. Loss of the commit response produces
  `db.tx.unknown_commit_outcome` with retry disabled. Reconcile durable state before any retry. Lost
  rollback acknowledgement is classified as a transient `db.connection.unavailable` under RFC 0019.
  The fixture makes no automatic retry in either case.

## Independent observations

The raw controls keep a transaction and a real, unexecuted Drizzle select builder across transaction
exit. Both can execute SQL afterward. A separate unauthorized read reaches PostgreSQL and fails at
schema authorization with 42501. None of these outcomes is a local refusal.

Each driver runs the following cases with one tenant A callback and one subsequent tenant B
callback.

| Owner action                                        | Expected durable A write    | Next session |
| --------------------------------------------------- | --------------------------- | ------------ |
| Acknowledged commit                                 | Once                        | Same         |
| Rollback, rejected callback or returning the handle | None                        | Same         |
| Abort or interrupt during SQL                       | None                        | Replacement  |
| Drop rollback acknowledgement                       | None                        | Replacement  |
| Drop commit acknowledgement                         | Once, unknown to the caller | Replacement  |

The disposable administrator holds an advisory lock. The probe waits for the owner's exact query,
PID, active state and advisory lock wait in pg_stat_activity before triggering cancellation. The
server must log 57014 for a user request followed by rollback. A statement timeout is a failure. For
reply loss, a private plaintext loopback relay withholds every byte after arming. It must observe
the expected CommandComplete and idle ReadyForQuery before closing the sockets. A driver exception
alone is insufficient. The administrator checks the persisted IDs independently.

Tenant statement logs bind every owner and borrower query to its backend. The probe checks the
runtime role and empty tenant setting before BEGIN, verifies tenant B sees only its own row before
and after stale operations, and enforces a two-second borrower deadline. It checks backend absence
before replacement and the same PID on healthy reuse. For each case it retries old handles,
extracted functions and previously constructed Effect programs before terminal SQL, before release,
after return and inside tenant B. All 560 attempts must fail locally with `db.tx.context_mismatch`,
zero log growth and the exact overall SQL transcript. Observations exclude timestamps, transient
PIDs, credentials and bind details. Statement logs do not measure network round trips.

The evidence covers cooperative, sequential callbacks, one loopback server and the two specific
post-command disconnects. The callback is trusted application code. Arbitrary SQL, generic builders,
nested transactions, competing fibers, hostile same-process code, arbitrary packet loss, TLS,
failover, cancellation racing COMMIT, shared pool equivalence and other dialects remain outside the
experiment. No throughput, general protocol recovery or release claim follows.

## Reproduce

Use a clean checkout of the evidence commit, Linux x64, Deno 2.9.8, a populated frozen fixture cache
and a writable temporary filesystem. On the N5 use the existing tmpfs at /ephemeral/tmp. Run the
following from the repo root. Verification reads Git objects and the saved observation only.

```bash
w=.llm/runs/rfc-0019-w0
s="$w/reruns/lifetime"
key=$(basename "$s"/observations/*.json .json)
taskset -c 0 deno run --frozen --allow-read --allow-run=git "$s/receipt.ts" verify "$key"
taskset -c 0 deno test --frozen --unstable-kv --allow-read "$s/validate_test.ts"
(cd "$w/fixtures" && taskset -c 0 deno test --quiet --config deno.json --node-modules-dir=none --cached-only --frozen --unstable-kv ../reruns/lifetime/{scope,fault}_test.ts)
taskset -c 0 deno run --allow-read --allow-run=git "$w/verify-receipt.ts"
```

The last command must still exit 1 with the original six blockers. Replay runs a fresh disposable
cluster on loopback, compares the complete normalized output and never writes a receipt. Run only
when local correctness probes are permitted. The trusted child needs subprocess, network and
temporary file access for initdb, pg_ctl and the relay. Only hashed fixture and supplement files are
copied to the temporary tree. The child uses the frozen lock offline without node_modules.

```bash
export TMPDIR=/ephemeral/tmp
taskset -c 0 deno run --frozen --allow-read --allow-env=TMPDIR --allow-run=git,deno --allow-write="$TMPDIR" "$s/receipt.ts" replay "$key"
```

Initial capture is restricted to the clean source commit directly atop
`6319c50d5c5383b6b57115dbdc5a0b5cb4172955`. The sole change in its immediate successor must be the
content-addressed observation. To reproduce the initial capture on that source revision only, use
the same variables and temporary filesystem.

```bash
taskset -c 0 deno run --frozen --allow-read --allow-env=TMPDIR --allow-run=git,deno --allow-write="$TMPDIR,$s/observations" "$s/receipt.ts" capture
```

The receipt binds both original command outputs, the preceding supplement, the active selector,
source tree, input digests and exact command. Any later integration revision needs fresh evidence.
