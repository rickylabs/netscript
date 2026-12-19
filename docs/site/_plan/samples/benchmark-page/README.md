# Benchmark page

The complete page, with 26 chart types, a feature table, controls, table views and the data. Open
`index.html`.

```sh
node build.mjs                                        # writes index.html
python3 extract.py all-stacks.csv <benchmark repo>    # writes data.json from new receipts
```

Compressed with gzip, the script is 26.7 KB and the data 16.5 KB.

| File                           | Content                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `data.json`                    | Two NetScript versions and 19 other stacks: throughput, latency, memory, CPU and cold starts |
| `src/core.js`                  | The draw list: scales, bars, text, hit areas, tooltip position                               |
| `src/figs.js`                  | One function per chart: data, state and width in, draw list out                              |
| `src/svg.js`                   | Colours and the SVG output                                                                   |
| `src/live.js`                  | Hover, keyboard, movement between two states                                                 |
| `src/say.js`                   | Every number in the text, read from the same data                                            |
| `src/page.mjs`, `src/page.css` | The page                                                                                     |
| `extract.py`                   | Turns benchmark receipts into `data.json`                                                    |

A chart returns shapes with a stable name, so the page can move each shape from its old to its new
position when the reader changes the CPU budget. The same list gives the table view and the text for
screen readers.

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

## Before it becomes a docs page

This code was written to settle the design. The names in `figs.js` are short and there are no unit
tests. The docs need typed modules and tests for each chart function.
[The plan](../../16-docs-engine-plan.md) compares this renderer with TanStack Charts before that
work starts.
