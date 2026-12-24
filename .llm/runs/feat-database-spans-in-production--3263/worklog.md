# Worklog

## The cost of the instrumentation

(numbers follow)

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
| The codes of a lost connection | 2 |
| The error of the caller inside the span, for PostgreSQL, MySQL and SQL Server | 1 each |
| `unknown` for an error without an entry, for the same three | 1 each |
| A query with a name of its own, for each of the five adapters | 1 each |
| The switches in the generated module | 2 |

## Polls without work

No loop of a generated project or a first-party plugin queries the project database on its own. The
scheduled jobs of the starters run at most once each minute, inside the trace of the job. Health probes
use the connection without the guard and have no database span.
