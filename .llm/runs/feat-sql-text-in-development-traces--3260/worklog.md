# Worklog

## A real project

`netscript-dev init sqltrace --db postgres --service --service-name members`, then `aspire start`,
one `POST /api/members` and one search. Read from the telemetry API of the Aspire dashboard:

```text
SELECT members   select "id", "name", "status", "created_at" from "app"."members" where "app"."members"."name" ilike $1 order by "app"."members"."id" desc limit $2 offset $3
INSERT members   insert into "app"."members" ("id", "name", "status", "created_at") values (default, $1, $2, default) returning "id", "name", "status", "created_at"
```

- The marker of the calls is in no database span and in no log record. The HTTP span has it in the URL
  of the search, as before.
- A failing query (an id outside of the integer range) has the statement with `$1`, the status `Error`
  and no text of the driver.
- `queryText: false` in `database/postgres/mod.ts` and a restart: two database spans, none with text.

The same service against the same database, started by hand with an OTLP collector:

| Environment | Spans | Database spans | With text |
| --- | --- | --- | --- |
| `NODE_ENV=production`, as in the published manifest | 10 | 0 | 0 |
| `NODE_ENV=production` and `NETSCRIPT_ENV=development` | 10 | 0 | 0 |
| neither | 10 | 0 | 0 |
| `NETSCRIPT_ENV=development` | 12 | 2 | 2 |

`aspire do publish-manifest` writes five `env` blocks, none with `NETSCRIPT_ENV`. The two backends get
`NODE_ENV=production`.

## The cleaner against the engines

Random statements with a marker in each place. A marker that the engine returns as a value and that is
still in the cleaned text counts as a leak. Only statements with a marker left in the text go to the
engine.

| Engine | Generated | Sent | Accepted | Leaks |
| --- | --- | --- | --- | --- |
| PostgreSQL 18, `standard_conforming_strings` on and off | 548,088 | 133,400 | 13,365 | 0 |
| MySQL 8.4, four SQL modes | 908,032 | 126,512 | 8,251 | 0 |
| SQL Server 2022, `QUOTED_IDENTIFIER` on and off | 530,708 | 55,993 | 3,076 | 0 |
| `node:sqlite` | 2,504,668 | 787,354 | 32,862 | 0 |
| Turso | 1,244,442 | 368,850 | 25,210 | 0 |

With `enableDoubleQuotedStringLiterals: true` the check finds leaks in SQLite, so it can see one. The
adapter opens the database itself and never sets this option.

## Findings on the way

- A bare word in `ALTER VIEW … SET (option = word)` stayed in the text. Fixed, with a test.
- An id outside of the integer range answers 503 `db.connection.unavailable`. It was so before.
