# Worklog

## The cost of the instrumentation

A generated PostgreSQL project in production, PostgreSQL 18.6 on the same computer (AMD Ryzen 7 255),
Deno 2.9.8. The same process runs the same load with and without the recording, in turns. Each case ran
three times. The controls have no recording on either side and show the spread of the method.

One query by primary key, 23,791 pairs of 20 queries. The middle of the three rounds, then each round:

| Case | Query without | Added for each query | Rounds |
| --- | --- | --- | --- |
| no exporter | 118 µs | +2.7 µs | +2.8, +2.4, +2.7 |
| OTLP exporter | 120 µs | +24.4 µs | +29.9, +23.6, +24.4 |
| OTLP exporter, sampler keeps 10 % | 154 µs | +18.2 µs | +18.2, +13.8, +25.0 |
| control, no exporter | 115 µs | +0.1 µs | −0.3, +0.1, +0.4 |
| control, OTLP exporter | 130 µs | +0.5 µs | +0.2, +0.6, +0.5 |

The HTTP service with 16 connections and one query for each request, 440,780 requests with the
recording. The processor time counts all threads of the process, so it has the work of the exporter too.

`GET /api/members/:id`, one row:

| Case | Requests/s without | Change (lowest to highest round) | p99 without → with | Processor time for each request |
| --- | --- | --- | --- | --- |
| no exporter | 3640 | −1.9 % (−2.9 to +1.0) | 11.4 → 11.2 ms | +5 µs |
| OTLP exporter | 2133 | −2.2 % (−5.5 to −1.6) | 18.6 → 20.8 ms | +20 µs |
| OTLP exporter, sampler keeps 10 % | 2427 | −1.6 % (−4.9 to +0.9) | 16.7 → 14.6 ms | +9 µs |
| control, no exporter | 3094 | −0.8 % (−6.9 to −0.1) | 12.2 → 13.2 ms | +6 µs |
| control, OTLP exporter | 2130 | +0.4 % (−0.7 to +2.9) | 16.9 → 19.2 ms | +1 µs |

`GET /api/members`, 20 rows:

| Case | Requests/s without | Change (lowest to highest round) | p99 without → with | Processor time for each request |
| --- | --- | --- | --- | --- |
| no exporter | 2960 | −1.1 % (−3.0 to +1.1) | 12.0 → 12.2 ms | +13 µs |
| OTLP exporter | 1640 | −6.3 % (−7.3 to −5.0) | 19.8 → 25.8 ms | +54 µs |
| OTLP exporter, sampler keeps 10 % | 2157 | −3.5 % (−4.2 to −2.7) | 15.8 → 14.9 ms | +24 µs |
| control, no exporter | 2359 | +1.2 % (+0.7 to +3.1) | 16.1 → 13.9 ms | −11 µs |
| control, OTLP exporter | 1925 | −0.4 % (−0.6 to −0.3) | 16.2 → 19.5 ms | +3 µs |

- Without an exporter a query takes about 3 µs longer. The change in requests per second is within the
  spread of the controls.
- With an exporter a query takes about 24 µs longer, and the service answers 2 to 6 % fewer requests at
  full load. The exporter with the spans of HTTP alone costs far more: about 2,100 in place of 3,100 to
  3,600 requests per second.
- p99 moves by 3 ms in the controls too, so only the 6 ms of the list with an exporter are above the spread.

Before the hot path was made shorter, a query took 5.9 µs longer without an exporter, 31 µs with one and
22 µs with a sampler. What made it shorter: labels and attributes are built once for each kind of query,
one promise less, and no plugin in the driver.

## The project in production

`netscript-dev init` with `--db postgres --service`, the packages of this branch, the generated
service against PostgreSQL 18.6 with an OTLP collector. Three reads, one insert, one insert that a
check constraint refuses.

| Environment | Spans | Database spans | With statement | Metrics |
| --- | --- | --- | --- | --- |
| `NODE_ENV=production` | 46 | 5 | 0 | 4 |
| none | 46 | 5 | 0 | 4 |
| `NETSCRIPT_ENV=development` | 46 | 5 | 5 | 4 |
| `NODE_ENV=production`, `enabled: false` | 41 | 0 | 0 | 0 |

- The parent of each database span is the handler of its request.
- The refused insert has the status `Error` and `db.constraint.check`, as `error.type` and as the type and
  the message of the exception. PostgreSQL puts the whole row into the detail of this error.
- The marker of the two inserts is nowhere in what the collector got.

## The tests notice each part

47 tests of the final code, with one part taken back at a time:

| Taken back | Failing tests |
| --- | --- |
| Spans outside development | 13 |
| The option `enabled` | 1 |
| The rule for the statement | 6 |
| The class of an error in place of the message of the driver | 7 |
| One record for a query under `instrument()` | 2 |
| The mark holds each target, not only the last one | 2 |
| The codes of a `DbError` | 6 |
| The error of the caller inside the span, for PostgreSQL, MySQL and SQL Server | 1 each |
| `unknown` for an error without an entry, for the same three | 1 each |
| The code of a lost connection, for the same three | 1 each |
| A query with a name of its own, for each of the five adapters | 1 each |
| The switches in the generated module | 2 |

## Polls without work

No loop of a generated project or a first-party plugin queries the project database on its own. The
scheduled jobs of the starters run at most once each minute, inside the trace of the job. Health probes
use the connection without the guard and have no database span.

## Reviews

Three independent reviews by another model family, each with the points and grades of the one before. Each
ended with "pass with minor findings". Grades from 1 to 10:

| Area | First | Second | Third |
| --- | --- | --- | --- |
| No value in a span | 9 | 9 | 9 |
| Spans in production and the switch | 9 | 9 | 9 |
| No change for existing users | 8 | 9 | 9 |
| The cost | 8 | 8 | 8 |
| Tests | 8 | 9 | 9 |
| Documentation | 8 | 8 | 9 |
| Size of the public surface | 9 | 9 | 9 |

The points of the third review and their answers:

- A lost connection that a driver reports in `cause`, `originalError` or the message had `unknown` in the
  span. The mappers now tell it from an error without an entry.
- MySQL and SQL Server map an error inside the span only when there is a span.
- The list of socket codes in the telemetry entry is gone. The adapters know the codes of their driver.
- The tests also check the code that the caller gets.
- The type checker requires each `DbErrorCode` in the list of the telemetry entry.
