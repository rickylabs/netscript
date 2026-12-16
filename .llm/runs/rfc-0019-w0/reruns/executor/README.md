# W0 fenced Drizzle execution on shared PostgreSQL sessions

This independent RFC 0019 experiment for #2790 starts from
`df9126988ab20cdd51e49931180545fc2a0aa1c4`. It preserves the active W0 selector, both earlier
experiments, the direct driver failures and the six blockers. It does not authorize W1 or change
runtime packages.

## What is fenced

The Promise port implements `transaction<T>(fn, options)` with a generic result, an opaque branded
handle, target, spaces, depth and signal. A private binding per invocation connects that handle to a
Drizzle session. A repository may build a real select, insert, prepared statement, parameterized
lookup or deferred Effect. At actual dispatch the binding checks identity, async context, current
savepoint, revocation, cancellation, pending work and repository SQL policy. No user-facing object
receives a driver connection or pool. An escaped object may survive as a JavaScript value. Its
authority ends with the callback.

The native path uses Drizzle's pg-proxy builder/session API with the actual Drizzle postgres client
reserved from a shared max-one pool. The Effect path uses EffectPgDatabase with a custom
PgEffectSession and PgEffectPreparedQuery. Effect execution crosses into a reserved @effect/sql-pg
PgConnection. PgPool.reserve and PgPool.invalidate allow targeted retirement before closing the
lease, including when the pool has a waiter. Both paths fence below builder creation. The original
stock transaction paths remain in the raw controls. Each still permits a post-return SELECT 1 and a
previously built lazy select. A different read reaches PostgreSQL and fails with 42501. The verifier
requires all three observations.

The diagnostic for stale execution is `db.tx.context_mismatch`. Drizzle can wrap it in a query error
or Effect Cause. The probe follows the wrapper to the exact private error identity. Every refusal
also requires zero server log growth and the expected full statement transcript. Rejected SQL,
driver errors and timeouts cannot substitute for a local refusal. The normalized transcript omits
transient PIDs, timings, credentials and bind data.

## Evidence and terminal decisions

- Both drivers exercise three depths, same-depth sibling reuse, incompatible targets and tenants, a
  suspended parent, a grandchild callback failure, and a sibling SQL error. PostgreSQL must log the
  complete SAVEPOINT, ROLLBACK TO and RELEASE order on the same backend. The outer result and
  independently queried durable writes must agree. A detached Effect fiber starts before closure and
  resumes a prebuilt program while another tenant is using the session.
- Each driver also performs 104 sequential alternating transactions on a single backend. A bound
  lookup must return its own tenant's row and hide the other's. Each previous prepared statement
  must fail during the next borrow. The verifier reconstructs the digest of all 728 commands per
  driver. These are correctness assertions only.
- The administrator holds an advisory lock until the owner exits. The probe requires an active
  advisory wait for the exact query and PID, one real pool waiter and an overlapping query refusal.
  It exercises caller abort, unjoined in-flight work and a separate interrupt of the Effect fiber.
  The server must report user-requested cancellation (57014). No terminal SQL may follow. The
  executor revokes, drains and retires the session with a nonretryable AbortError. The waiting
  tenant must get a different clean backend, see only its own row twice and leave the pool idle.
- A unique constraint deferred until COMMIT produces SQLSTATE 23505 on COMMIT and no durable write.
  The fixture reports a known nonretryable constraint failure. A loopback relay separately withholds
  the complete COMMIT response through idle ReadyForQuery, then disconnects. That write is visible
  exactly once to the administrator. The caller gets a nonretryable unknown commit outcome and must
  reconcile it before any retry. Withholding ROLLBACK yields connection unavailable. No callback is
  replayed.
- A normal rollback has both a cancellation signal and a bounded wait. Cancellation or uncertain
  protocol state skips rollback. Unit tests separately inject a non-cooperative rollback, failed
  release, interrupted callback, lost query transport, and cancellation racing a sent COMMIT. These
  injected cases are outside the live observation. A command tag of ROLLBACK and cleanup failure
  after an acknowledged commit have explicit nonretryable fixture labels.

## Limits and design implications

Keep the executor private and route all supported dispatch through the active lease. A stock raw
handle has no such fence. Exposing arbitrary driver methods, batch, pipeline, parallel, stream or
cursor execution would require corresponding execution hooks and tests. The repository supplies an
exact SQL allowlist for these fixtures. Arbitrary SQL, hostile in-process code, other runtimes and
dialects, general Effect service propagation, full raw-result metadata, cross-process failover, TLS
and cancellation races on a real COMMIT are unproven. Effect uses a custom Drizzle session and a
Promise bridge. The stock pooled helper remains outside this boundary. Detached work can survive a
callback, so application code must still supervise its fibers and observe rejected Promises.
Revocation applies when the callback settles or the signal fires. It cannot preempt arbitrary
synchronous callback code.

Only the tested constraint class is recognized as an explicit PostgreSQL commit rejection. A
production mapping needs additional known SQLSTATEs and protocol-state evidence. A transport failure
without a definitive reply must remain unknown. An upstream adapter would need per-query lifetime
validation, exclusive session acquisition, confirmed invalidation and bounded cleanup. No
throughput, network exchange count, release or independent acceptance claim follows.

## Reproduce

Use the clean observation commit on Linux x64 with Deno 2.9.8 and the frozen fixture cache for
Drizzle ORM 1.0.0-rc.6, Effect and @effect/sql-pg 4.2.0 and embedded PostgreSQL 18.6. From the
repository root run the following offline checks.

```bash
w=.llm/runs/rfc-0019-w0
s="$w/reruns/executor"
key=$(basename "$s"/observations/*.json .json)
taskset -c 0 deno run --frozen --allow-read --allow-run=git "$s/receipt.ts" verify "$key"
taskset -c 0 deno test --frozen --unstable-kv --allow-read "$s/validate_test.ts"
(cd "$w/fixtures" && taskset -c 0 deno test --config deno.json --node-modules-dir=none --cached-only --frozen --unstable-kv ../reruns/executor/port_test.ts)
taskset -c 0 deno run --allow-read --allow-run=git "$w/verify-receipt.ts"
```

The last command must exit 1 with the original six blockers. For replay only, when private
correctness probes are permitted, use a writable tmpfs. The trusted child starts a disposable SCRAM
cluster on loopback and a private relay for lost replies, then removes them. The parent copies only
committed, hashed inputs. The child uses offline frozen dependencies and ignores checkout
node_modules.

```bash
export TMPDIR=/ephemeral/tmp
taskset -c 0 deno run --frozen --allow-read --allow-env=TMPDIR --allow-run=git,deno --allow-write="$TMPDIR" "$s/receipt.ts" replay "$key"
```

Capture is restricted to the clean direct source child of the stated parent and creates a new
content-addressed observation exclusively. Its immediate successor must add just that observation.
Replay compares the entire normalized record. Later integration requires fresh evidence.

```bash
taskset -c 0 deno run --frozen --allow-read --allow-env=TMPDIR --allow-run=git,deno --allow-write="$TMPDIR,$s/observations" "$s/receipt.ts" capture
```
