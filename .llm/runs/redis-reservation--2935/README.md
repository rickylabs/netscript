# Fixed-window Redis experiment

For #2935 and #2953, isolated from production code. Deno 2.9.8 and a disposable
Redis 7 server. Four independent Deno processes each establish a connection, wait
for the parent to release a burst, then submit 64 reservations for the same key.
The parent checks the stored count and absolute expiry, and compares Redis
commandstats before and after each burst. Scripts run server-side. Every reservation
sends a single EVAL on an established connection. Automatic resend and reconnect
are disabled. An ambiguous write cannot safely be retried.

| Limit | Admitted in each of 3 runs | At quota | EVAL calls | PUBLISH calls |
| ---: | ---: | ---: | ---: | ---: |
| 1,000,000 | 256 | 0 | 256 | 0 |
| 100 | 100 | 156 | 256 | 0 |

The private test prefix is unique per process group. Tenant and subject use byte
lengths. Neither limit nor request identity enters the counter key. A changing
budget exercises 3 → 1 → 2 → 2 → 3, with admissions true, false, true, false, true.
The probe checks malformed numbers, values beyond safe integers, the maximum safe
count, incorrect expiry, pre-abort and delimiter collisions. The client checks
deadline alignment. The probe does not exercise a misaligned deadline. The script
trusts the client's aligned deadline, duration and limit. It uses the server clock
to reject reservations in a previous or future window. An invalid
counter raises an error and remains unchanged. No fallback increments the key.

[Raw readings](samples.jsonl) include worker process CPU summed across each burst,
wall time from dispatch through IPC collection, and nearest-rank p99 of the 256
individual promises. These short local runs are correctness and command counts.
They do not measure steady-state HTTP throughput, production tail latency, or the
cost of sending the full script compared with a primed EVALSHA cache.

## Reproduce

Run from the repository root with a dedicated empty Redis 7 instance and no other
client issuing EVAL or PUBLISH. Set NETSCRIPT_TEST_REDIS_URL to its URL. All keys
expire. If fewer than three seconds remain in the window, retry in the next minute.

```sh
probe=.llm/runs/redis-reservation--2935/probe.ts
deno check --frozen --unstable-kv "$probe"
for run in 1 2 3; do
  DISPOSABLE_REDIS_FIXTURE=1 deno run --cached-only --frozen -A "$probe"
done
```

An accepted adapter and reservation contract, failover and lost-response tests,
namespace migration, multi-process GCRA and authenticated HTTP status mapping remain
open. This experiment adds no public hook or automatic store selection.
