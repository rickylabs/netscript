# Benchmark page

The [benchmark page](../../../../content/benchmarks.md) reads `data.json` at build time. Run
`python3 extract.py all-stacks.csv <benchmark repo>` here to update the API measurements. The
extractor keeps the cold starts, web and runtime measurements and feature survey from the sample.

## Names of the NetScript versions

The page shows two versions and never a version number in a label:

| Id in `data.json`  | Name             | In narrow places | Meaning                                 |
| ------------------ | ---------------- | ---------------- | --------------------------------------- |
| `netscript-stable` | NetScript-stable | ns-stable        | The version that applications use today |
| `netscript-next`   | NetScript-next   | ns-next          | The coming version                      |

The exact versions are in `series` at the top of `data.json`, and the method section prints them. To
show new results, change `version` and `from` there and run `extract.py`. No chart and no text
changes.

## Data

`cells["<mode>.<cpus>"]["<stack>"]` holds one measurement.

| Field                 | Meaning                                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `rps`                 | Requests per second at 64 connections                                                                                |
| `runs`                | Results of repeated runs                                                                                             |
| `p`                   | Latency in ms: p50, p90, p95, p99, p99.9, maximum                                                                    |
| `L`                   | The same for all requests and for list, detail, create, update, delete, at full load, 200 and 50 requests per second |
| `load`                | Rate, p50, p99, and 1 if the step passed                                                                             |
| `slo`                 | Highest rate with p99 under 100 ms                                                                                   |
| `cpu`                 | CPU time per request in ms: application, PostgreSQL, Redis, OpenTelemetry                                            |
| `peak`, `idle`, `img` | Memory in MiB and image size in MiB                                                                                  |
| `cap`                 | PostgreSQL used all its CPU, so the stack could be faster                                                            |

`mode` is `raw` for database routes only and `batteries` for the full application.
