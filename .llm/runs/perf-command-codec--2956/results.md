# Command codec screen for #2956

Run `deno run --frozen -A .llm/runs/perf-command-codec--2956/profile.ts` five times per checkout.
Copy the probe into the same location on 070773b7f for the baseline. Deno 2.9.8 on shared Linux,
pinned to CPUs 0, 1, 8 and 9. The baseline ran first. Each process warmed each case for half the
reported iteration count. Values below are medians. CPU includes process user and system time.
Bytes measure V8 cumulative heap allocations per operation. Throughput uses elapsed wall time.
Near-limit samples contain just two operations each and are especially sensitive to GC.

The write creates a fresh memory executor and writes one row. Replay uses a committed receipt and
checks the replay outcome. The payload varies on the response side. Side records are disabled.
No HTTP or PostgreSQL costs are included. Profile the matched PG18 workload for request share,
queue drain, p99 and resident memory before making any deployment claims.

| Shape | Operation | CPU µs before → after | Allocated bytes before → after | Operations/s before → after |
| --- | --- | ---: | ---: | ---: |
| small | encode | 22.7 → 14.7 | 17471.2 → 11826.7 | 64790.3 → 126215.5 |
| small | decode | 16.6 → 8.8 | 12946.5 → 7880 | 104996.4 → 232256.7 |
| small | write | 168.7 → 136.3 | 88825.3 → 80012.1 | 8416.2 → 10550.3 |
| small | replay | 93.3 → 85.5 | 52389.2 → 49369.7 | 12668.5 → 13720.5 |
| nested | encode | 276.5 → 69.0 | 202125.3 → 91086.5 | 5403.4 → 15130.7 |
| nested | decode | 135.8 → 107.9 | 145487.3 → 88960.6 | 7437.3 → 13050.9 |
| nested | write | 577.6 → 370.4 | 477749.8 → 307676.6 | 1956.3 → 3273.0 |
| nested | replay | 307.4 → 177.4 | 240427.9 → 160346.6 | 3465.2 → 6051.2 |
| near-limit | encode | 40017 → 15000 | 10695648 → 4422308 | 25.0 → 66.8 |
| near-limit | decode | 30846 → 14576.5 | 8615652 → 4418664 | 32.4 → 68.6 |
| near-limit | write | 97744.5 → 46751 | 24526044 → 13826192 | 10.7 → 21.4 |
| near-limit | replay | 43719 → 25307.5 | 11719344 → 7535692 | 22.9 → 39.6 |
