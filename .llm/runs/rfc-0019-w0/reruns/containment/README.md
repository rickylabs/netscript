# W0 transaction containment experiment

This supplement tests a possible callback boundary on the existing Drizzle ORM 1.0.0-rc.6 and Effect
4.2.0 pins. The main W0 receipt remains blocked. Preserve its raw failure evidence and all six
blockers. The experiment cannot promote an adapter, approve W1 or change production behavior.

## Decision under test

Keep the driver, transaction, query construction and session context private. Offer only `ping()`,
`ids()` and `append()` through a frozen null-prototype object. The tenant and insert ID are bound
inside the operation closures. The fixture returns a scalar, a fresh frozen list of numbers or no
data. Callback decisions control commit or rollback and are never returned to another borrower. A
new invocation owns a fresh slot for the private operations. Revocation clears that slot before the
driver callback finishes. No retained method can rebind it.

The native callback uses an abort listener and a finally block. The Effect callback runs without the
PostgreSQL service or transaction service. Its programs acquire permission at execution time. Only
the private query runner re-enters the transaction context. A finalizer revokes access and the
callback failure or interruption propagates into the Drizzle transaction. This design adds a
separate Effect execution boundary and Promise crossings. No throughput or general Promise/Effect
bridge claim follows.

## Evidence and limits

The probe uses the existing disposable Linux x64 PG 18.6 helper with loopback SCRAM, mandatory RLS
and one connection per driver. It enables PostgreSQL statement logging on the fixture runtime role.
Raw post-commit transactions can still execute `SELECT 1`. An unscoped tenant read reaches
PostgreSQL and fails with SQLSTATE 42501 at schema authorization. Database denial is a positive
control for the server log and cannot count as a local refusal.

For each driver, the owner reads, writes, reads its own write, then commits, requests rollback,
rejects the callback or cancels between statements. The probe exercises retained methods before
release, after the transaction and during another tenant's active borrow. It also tries old native
methods immediately upon abort and replays previously constructed Effect programs. Every refused
attempt must produce the local `db.tx.context_mismatch` and no server-log growth. The independent
validator matches the complete statement sequence including transaction control, the owner's
still-active role after revocation, borrower visibility, reset session, persisted IDs and idle pool.
A single backend PID per driver establishes reuse. The observation drops ephemeral PIDs, timestamps,
bind details and credentials. Writes are checked separately via the fixture administrator. The
two-second borrower deadline is enforced in the probe.

This tests sequential terminal operations and controlled rollback. It does not establish protocol
recovery, connection disposal on abort, cancellation of in-flight I/O, nested transactions, hostile
code isolation, concurrent fibers, other dialects, general query builder safety or an implementation
of the production transaction API. The log establishes SQL execution and permission errors in this
fixture. It does not count network exchanges.

## Reproduce

Use a clean checkout of the supplemental evidence commit and Deno 2.9.8 with the existing fixture
dependencies. From the repository root, verify Git provenance and the saved observation without
starting a database, then optionally replay on a fresh private PG cluster.

```bash
w=.llm/runs/rfc-0019-w0
s="$w/reruns/containment"
for file in "$s"/observations/*.json; do
  key=$(basename "$file" .json)
  taskset -c 0 deno run --frozen --allow-read --allow-run=git "$s/receipt.ts" verify "$key"
  taskset -c 0 deno run --frozen --allow-read --allow-run=git,deno "$s/receipt.ts" replay "$key"
done
taskset -c 0 deno test --frozen --unstable-kv --allow-read "$s/validate_test.ts"
(cd "$w/fixtures" && taskset -c 0 deno test --frozen --config deno.json --unstable-kv ../reruns/containment/scope_test.ts)
taskset -c 0 deno run --allow-read --allow-run=git "$w/verify-receipt.ts"
```

The last command must exit 1 with the original six blockers. Replay compares a fresh observation
against the saved normalized output and writes no receipt. Initial capture is restricted to the
clean direct child of `0b631fc846eaab68124c23dac0dadb90891e3d97` named by the evidence. At that
source revision use the command below once. Commit the resulting content-addressed observation
separately. The verifier checks both Git trees, the main selector and raw control, source and
dependency bytes and exact invocation.

```bash
taskset -c 0 deno run --frozen --allow-read --allow-run=git,deno --allow-write="$s/observations" "$s/receipt.ts" capture
```
