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

The final tests against the final code with one part taken back:

| Taken back | Failing tests |
| --- | --- |
| Spans outside development | 9 |
| The option `enabled` | 1 |
| The rule for the statement | 5 |
| The class of an error in place of the message of the driver | 2 |
| One record for a query under `instrument()` | 1 |
| A query with a name of its own, for each of the five adapters | 1 each |
| The switches in the generated module | 2 |

## Polls without work

No loop of a generated project or a first-party plugin queries the project database on its own. The
scheduled jobs of the starters run at most once each minute, inside the trace of the job. Health probes
use the connection without the guard and have no database span.
