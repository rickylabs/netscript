# @netscript/bench

**The NetScript self-bench instrument: measure how effectively a coding agent builds a working
NetScript service in an isolated sandbox.**

The clean-architecture runner drives an agent through a task, runs a frozen black-box HTTP suite
after every turn, and scores the attempt on four axes. This package is an internal instrument — it
is not published to JSR (`publish: false` in its `deno.json`) and is consumed only from inside the
NetScript repository.

> **Status.** The full instrument architecture ships here, validated end-to-end by unit tests with a
> deterministic **fake driver**. Committed golden references cover `t1-storefront-api` and
> `t2-saga-queue-cron`; the real **conformance** gate boots both and runs their frozen suites green
> over HTTP. Only the live paid agent run (`bench self` without `--fake`) remains gated pending a
> cost/key/cadence decision.

## Check repeated PG18 Batteries trials

The independent `pg18-slo` command reads existing PG18 matrix 2.2.0 receipts. It never
starts a service or schedules load. Supply one app, CPU allocation and build per invocation.
Choose your floors and ceiling before running the workload. The numbers below illustrate
the syntax and have no release significance.

```sh
deno run --allow-read --allow-env packages/bench/cli.ts pg18-slo \
  --screening --blocks 2 --min-capacity 500 --min-throughput 600 --max-p99 60 \
  receipts/block-1.json receipts/block-2.json
```

For confirmation, replace `--screening` with `--analysis path/to/analysis.json`, supply the
planned block count (at least eight) and pass every selected receipt for the cell. The
matrix harness owns the plan, fault adjudication and choice of trials. Use its completed
analysis from a trusted run. The command verifies the run and plan digest and hashes the
exact contents of every receipt against the selected cell and block. Run it separately
for each CPU allocation. Screening is exploratory and requires at least two blocks here.

The reader accepts only the default full-ORM, non-preview Batteries variant. It checks
the application CPU set, workload and build pins, generator windows, operation totals,
ledger, verdicts and capacity bounds. Block numbers must be consecutive. A replacement
may run after later blocks if the selected trials do not overlap in time.

Each block must meet all three budgets. Capacity uses the passing end of a resolved
open-loop bracket. A higher probe can fail on latency, unsent requests, bad responses,
timeouts, queue drain, writes or sustained connection overruns. Its reasons appear in
`probes`. The passing and failing bounds remain visible when a search cannot resolve.
Infrastructure pressure at either final bound sets `limitedBy` to `infra` and prevents an
application capacity pass. Other flags, including a single connection overrun, restarts
and busy load cores, appear in `caveats` alongside warm-up drift.

Throughput counts correct responses inside the closed 64-connection window of 20 seconds.
The latency ceiling applies at 200 requests per second. The independent protocol test
counts requests over 100 ms at every open-loop rate. A latency-only miss keeps its p99.
Wrong or unreconciled answers suppress the affected metric.

Exit zero means all blocks passed. Exit 1 reports per-block reasons for a failed fixed
profile, warm-up, budget or unproven application capacity. Exit 2 reports invalid
measurements such as a saturated generator, inconsistent evidence or a selection error.
Diagnostics include available receipt identity and provenance. Check the revision and
framework version against the intended candidate. Screening remains exploratory.
The report makes no cross-framework comparison and cannot certify a release.

## Why it exists

- **Black-box scoring** — the agent never sees the frozen suite or the golden reference; only the
  agent-facing prompt and guidance are seeded into the sandbox.
- **Turn-resolved signal** — the suite runs after every assistant turn, so the score captures how
  fast an attempt converges, not just whether it finishes.
- **Pinned, comparable runs** — a `RunManifest` pins model id, agent tooling version, and
  NetScript/Deno/lockfile versions; runs are only comparable when the pins match. The framework is
  pre-1.0 and moving fast, so a score is a reading of one pinned corpus state, not an absolute.
- **Honest cost accounting** — cost is priced from a pinned per-model table in `bench.config.ts`;
  the instrument never fabricates pricing.

## Protocol

1. A **task** (`tasks/t1-storefront-api/`, `tasks/t2-saga-queue-cron/`) provides an agent-facing
   `prompt.md`, per-lane guidance, a provisional `rubric.md`, and a **frozen**
   `tests/frozen-suite.ts` the agent never sees.
2. The runner provisions a throwaway **sandbox** in the OS temp area and seeds it with the
   agent-visible files only — the frozen suite and any golden reference are withheld.
3. The **agent driver** yields assistant **turns**. A turn is one assistant message boundary,
   tool-round inclusive.
4. After each turn the **test runner** boots the candidate service and runs the frozen suite once,
   recording the aggregate result.
5. The loop stops at the first fully-green suite, or at the turn/wall caps.
6. The **scorer** normalizes each metric against fixed anchors, weights it by the active preset, and
   emits a composite. **Reporters** persist a light scored summary (committed to `results/`) and a
   heavy raw trace (gitignored).

## Metrics

| Metric           | Direction | Anchor (worst → best) | Default weight |
| ---------------- | --------- | --------------------- | -------------- |
| `test_pass_rate` | higher    | 0 → 1                 | 0.45           |
| `turns_to_green` | lower     | 80 → 5                | 0.15           |
| `cost` (USD)     | lower     | \$2.00 → \$0.05       | 0.10           |
| `wall_seconds`   | lower     | 900 → 60              | 0.10           |
| `lines_of_code`  | —         | report-only           | 0.00           |

`turns_to_green` is the 1-based turn count at which the suite first goes fully green, or `null`
(scores 0) if it never does within the caps. The `default` preset holds a **0.20 rubric reserve**
out of the scored axes until the rubric axis lands, so a composite is **provisional** and sums to
0.80 by design. The `encore-parity` preset drops the reserve and tilts toward efficiency.

Tasks persist via `@netscript/kv` (`getKv()`), **not** the relational DB layer — the bench
deliberately does not touch DB wiring. A summary flagged `fake` is a pipeline proof, not a benchmark
result.

## Quick example

```bash
# From packages/bench:

# Pipeline proof — deterministic fake driver, no API key, no service.
deno task cli self --fake

# Conformance — key-free gate: boots each golden reference, runs both frozen
# suites green over HTTP (with real KV-preserving restarts).
deno task cli conformance

# Type-check and unit tests.
deno task check
deno task test
```

The fake run prints a scored summary table per task (composite, pass rate, turns-to-green, cost)
flagged as a fake-driver pipeline proof. The live self-bench (`deno task cli self`) uses a pinned
model and real agent tooling and stays gated as noted above.

## Architecture

```
src/
  domain/       readonly types + pure helpers (metrics, scoring, manifest, artifacts)
  ports/        interface seams (AgentDriver, SandboxProvider, TestRunner, …)
  adapters/     agent (claude-code, fake), sandbox, test-runner, http, reporting
  application/  runner (turn accounting), scoring (normalizer + scorer), builders
  presentation/ cli
tasks/          task specs + frozen suites (t1 storefront; t2 saga/queue/cron)
results/        committed scored summaries
```

The scored summary schema, the frozen-suite contract, and the port seams are the stable surface; see
`mod.ts` (root export) and `./config` (`bench.config.ts`). The package is self-contained — no
cross-imports from other internal test tooling — so it can be lifted to a standalone repository if
the program calls for it.

## Docs

- **Positioning and scope**: [POSITIONING.md](./POSITIONING.md)
- **Task specs**: [tasks/](./tasks/)
- **Committed scored summaries**: [results/](./results/)

## Compatibility

Internal to the NetScript repository; requires Deno 2+ with `--unstable-kv` (the tasks persist via
`@netscript/kv`). Deferred: the live paid agent path, N-repeat runs, and the composite rubric axis.

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Not published
to JSR.
