# PostgreSQL relay and tracing measurements

For #2944 and #2942 on 070773b7f. Deno 2.9.8, Prisma 7.10.1, PostgreSQL 18.6,
one client connection. These isolated counts cover the store boundary. The release
workload, HTTP and worker processes, external delivery, wake-up latency and queue drain
are separate gates. No production port, callback, schema or default changes here.

## Results

Three fresh Deno processes per mode used the same disposable server. Each ran one
empty warm-up claim, then each row of the table once. Statements include transaction
control and isolation settings. Calls and commits are pg_stat_statements deltas excluding
the counter query. Span counts use the in-memory simple processor, including Prisma's
transaction-related db_query spans. The SQL filter uses the existing ignoreSpanTypes.

| Work | Statements | Commits | Full spans | SQL-only spans | Tracing off |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20 empty claims | 80 | 20 | 140 | 40 | 0 |
| 20 experimental due checks | 20 | 0 | 60 | 20 | 0 |
| 64 individual settlements | 256 | 64 | 448 | 128 | 0 |
| 64 settlements in one experimental update | 4 | 1 | 7 | 2 | 0 |

Median process CPU in microseconds and V8 allocated bytes per **whole row** follow.
Samples include assertions. They exclude server CPU, GC outside the interval and OTLP
transport. The modes rotated in the order below. Within a process the order of work
was fixed. Small, noisy runs cannot establish the share of tracing in request CPU or
predict throughput. Allocations measure churn, not retained memory. Raw readings and
span names are in [samples.jsonl](samples.jsonl).

| Work | Full µs / bytes | SQL-only µs / bytes | Off µs / bytes |
| --- | ---: | ---: | ---: |
| Empty claims | 35,956 / 35,873,760 | 28,413 / 25,742,176 | 31,629 / 26,433,208 |
| Due checks | 12,168 / 10,215,376 | 6,539 / 6,400,360 | 5,287 / 3,623,024 |
| Individual settlements | 163,334 / 46,689,728 | 138,900 / 44,322,472 | 125,862 / 28,317,880 |
| Grouped settlement | 2,497 / 1,068,152 | 2,539 / 2,792,792 | 2,013 / 844,384 |

## What this establishes

- Grouping published events can reduce commit count. Each test stores the acceptance
  identity and time with publication. The trial compares token and live lease after
  locking. It rejects an expired lease even with a pre-expiry caller timestamp, then
  reclaims the same two message and dedupe IDs. A mixed stale and current batch settles
  just the current token. Retrying that batch cannot republish a settled row.
- This models abandoned claims by waiting past expiry. No external effect, process
  kill or acknowledgement recovery was exercised. A production design needs bounded
  collection time, per-event acceptance data, cancellation handling, contention tests
  and crash recovery under load. The trial uses one acceptance time for the group.
- A plain due check still costs 20 statements and 20 SQL spans at 20 polls per second.
  It cannot satisfy the idle budget. Measure subscribe-before-scan, missed notifications,
  reconnect and scheduled retries with a budgeted listener before choosing a default.
- A real SELECT 1/0 was rejected, yet its db_query span ended with UNSET in both tracing
  modes at this revision. Preserve error reporting before reducing span detail.

## Reproduce

Use a dedicated, empty PostgreSQL fixture, with pg_stat_statements preloaded and
installed and the command-store migration applied to the postgres database. No other
client may use the outbox during this run. Supply COMMAND_POSTGRES_SOCKET, PGPORT and
PGPASSWORD for the postgres user. The probe mutates test rows and removes its own
rows by execution ID. Generate the same client and transaction bridge as conformance.

```sh
fixture=packages/database/tests/fixtures/command-store
scratch=.llm/tmp/trace-2941
mkdir -p "$scratch"
cp "$fixture/schema.prisma" "$scratch/"
deno run --frozen -A npm:prisma@7.10.1 generate --schema="$scratch/schema.prisma"
rg -l '"@prisma/client/' "$scratch/.generated" --hidden --no-ignore |
  xargs sed -i 's|"@prisma/client/|"npm:@prisma/client@^7.10.1/|g'
sed 's|../../../commands.ts|../../../packages/database/commands.ts|' \
  "$fixture/command-store.ts.template" > "$scratch/command-store.ts"
for mode in full sql off off sql full sql full off; do
  DISPOSABLE_COMMAND_FIXTURE=1 deno run --frozen -A .llm/runs/relay-profile--2944/profile.ts "$mode"
done
```
