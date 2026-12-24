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
| PostgreSQL 18, `standard_conforming_strings` on and off | 761,691 | 185,024 | 18,251 | 0 |
| MySQL 8.4, four SQL modes | 1,370,763 | 191,901 | 12,526 | 0 |
| SQL Server 2022, `QUOTED_IDENTIFIER` on and off | 825,660 | 83,725 | 4,844 | 0 |
| `node:sqlite` | 3,018,369 | 918,576 | 39,993 | 0 |
| Turso | 1,460,042 | 434,350 | 29,920 | 0 |

The last two rows are from the final code. For the other three engines that code gives the
same text as the code before the second review, or none, in 3,060,000 random statements.

## Double-quoted words in SQLite and Turso

Random queries over two tables and a view: joins, inner queries, `with`, compound queries, `insert`,
`update`, `delete`, `on conflict` and `returning`. Columns and aliases also have the names of keywords,
such as `materialized`, `conflict` or, in Turso, `union`. Each word that stays in the text goes back to the
engine in backticks, which never hold a string. The engine refuses the statement when such a word is no
name.

| Engine | Accepted | With a word read as a string | Words kept | Wrong |
| --- | --- | --- | --- | --- |
| `node:sqlite` with `enableDoubleQuotedStringLiterals` | 311,561 | 199,888 | 1,177,730 | 0 |
| Turso | 36,381 | 23,030 | 127,384 | 0 |

The code before the first review fails this check in 11,945 of 19,220 statements, the code
before the second review in 582 of 83,315. Turso's engine
stops with a panic on some of the generated queries, so its runs are short. A smaller form of the check
is in `statement_test.ts`.

## Findings on the way

- A bare word in `ALTER VIEW … SET (option = word)` stayed in the text. Fixed, with a test.
- An id outside of the integer range answers 503 `db.connection.unavailable`. It was so before.

## First review

Reviewed head: `aeeabe1fa`. Verdict: FAIL, with two blockers, five important and seven minor points.

| Point | Answer |
| --- | --- |
| 1, 2: a double-quoted value stays in the text (Turso, SQLite) | Fixed. The place of the word decides, for both engines. |
| 3: options of a view | Fixed, with the depth of the parentheses. Names of roles and other objects stay, as the names of tables do. |
| 4: the generated module ignores `queryText: false` of a caller | Fixed: `recordSpans({ queryText: true, ...options })`. |
| 5: SQL Server batches without a semicolon | Fixed. Such a command sends no text. |
| 6: `ASPNETCORE_ENVIRONMENT` | Fixed. It can turn development off. |
| 7: documentation | Corrected. |
| 8: a text that fits is cut | Fixed. |
| 9: a comment counts as an export | Fixed. |
| 10: gauges stay after `shutdown` | Intended, now in the JSDoc. |
| 11, 12, 13, 14 | No change. The review calls them safe or no bug. |

13 of the new or changed tests fail on the reviewed code.

## Second review

Reviewed head: `2e321fbd3`. Verdict: FAIL, with one blocker and four minor points.

| Point | Answer |
| --- | --- |
| 1: `select "value" as materialized` keeps the value | Fixed. A query after `with` needs its whole form and its place. The same goes for each other keyword that SQLite or Turso also accepts as a name. |
| 2: exports in comments or under another name | Fixed. |
| 3: a second `SET` on an error span | Fixed. A command has one `SET`, and none after `SELECT` or `VALUES`. |
| 4: documentation | Corrected. |
| 5: safe question marks | No change. The review calls them safe, and no statement of Drizzle has them. |

The new cases fail on the reviewed code.

## Third review

Reviewed head: `ed4d99941`. Verdict: PASS WITH MINOR FINDINGS. The grades of the three reviews:

| Criterion | First | Second | Third |
| --- | --- | --- | --- |
| No value in a span | 4 | 7 | 9 |
| Nothing in production | 8 | 9 | 9 |
| No change for existing users | 9 | 9 | 9 |
| Tests | 6 | 8 | 8 |
| Documentation | 6 | 7 | 9 |
| Size of the public surface | 9 | 9 | 9 |

| Point | Answer |
| --- | --- |
| 1: `insert … select … on conflict ("id")` without `where` loses a name in Turso | Fixed, with a test. Drizzle writes a `where` there. |
| 2: three places on error spans | Fixed, with tests. Each fix shows less than the reviewed code. |
| 3: `UPDATE` in a statement that no engine accepts | No change. The words that stay are names, see the settled points. |
| 4: strings and type exports in the check of the engine module | No change. The generated module has a function. |
| 5: documentation and tests | The README names the five variables. A test sends `as materialized` through real SQLite and Turso. |
