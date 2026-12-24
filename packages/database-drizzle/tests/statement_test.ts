import { assert, assertEquals, assertFalse } from '@std/assert';
import { DatabaseSync } from 'node:sqlite';
import { count, defineRelations, desc, eq, gt, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { alias, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { SpaceDialect } from '../src/domain/space.ts';
import { cleanStatement } from '../src/telemetry/statement.ts';

type Case = readonly [statement: string, text: string | undefined];
const dialects = ['postgres', 'mysql', 'mssql', 'sqlite', 'turso'] as const;
const known = new Map([
  ['app__members', new Set(['id', 'name', 'team_id'])],
  ['app__teams', new Set(['id', 'status'])],
  ['a`b', new Set(['id'])],
]);

function verify(dialect: SpaceDialect, cases: readonly Case[]) {
  for (const [statement, text] of cases) {
    assertEquals(cleanStatement(statement, dialect, known), text, `${dialect}: ${statement}`);
  }
}

Deno.test('placeholders and names stay as Drizzle writes them', () => {
  verify('postgres', [[
    'select "id", "name" from "app"."members" where "members"."id" = $1 order by "id" limit $2',
    'select "id", "name" from "app"."members" where "members"."id" = $1 order by "id" limit $2',
  ]]);
  verify('mysql', [[
    'insert into `app__members` (`id`, `name`) values (default, ?) on duplicate key update `name` = ?',
    'insert into `app__members` (`id`, `name`) values (default, ?) on duplicate key update `name` = ?',
  ], [
    'update `t` join (select `id` from `u`) `x` on `x`.`id` = `t`.`id` set `t`.`a` = ?',
    'update `t` join (select `id` from `u`) `x` on `x`.`id` = `t`.`id` set `t`.`a` = ?',
  ]]);
  verify('mssql', [[
    'select [id] from [app].[members] order by [id] offset @par0 rows fetch next @par1 rows only',
    'select [id] from [app].[members] order by [id] offset @par0 rows fetch next @par1 rows only',
  ]]);
  for (const dialect of ['sqlite', 'turso'] as const) {
    verify(dialect, [[
      'update "app__members" set "name" = ? where "app__members"."id" = ?2 returning "id"',
      'update "app__members" set "name" = ? where "app__members"."id" = ?2 returning "id"',
    ]]);
  }
});

Deno.test('each kind of literal becomes a question mark in each dialect', () => {
  const shared: Case[] = [
    ["select 'plain', 'it''s', '' from t", 'select ?, ?, ? from t'],
    ['select 1, 1.5, .5, 2., 1e9, 1.5E-3, -7 from t', 'select ?, ?, ?, ?, ?, ?, -? from t'],
    ["select date '2026-12-24' from t", 'select date ? from t'],
    ['select true, FALSE, null from t', 'select ?, ?, null from t'],
    ["select x from t where a in ('x', 2)", 'select x from t where a in (?, ?)'],
    ["select '-- no comment', '/* none */', '$1 ? @p1' from t", 'select ?, ?, ? from t'],
  ];
  for (const dialect of dialects) verify(dialect, shared);
  verify('postgres', [
    [String.raw`select E'it\'s', e'\\', 'C:\dir', E'a''b' from t`, 'select ?, ?, ?, ? from t'],
    ["select $$a 'b' $1$$, $tag$ $$ x $other$ $tag$ from t", 'select ?, ? from t'],
    ["select B'01', x'1F', N'n', U&'d\\0061t' from t", 'select ?, ?, ?, U&? from t'],
    ['select 0x1F, 0o17, 0b11, 1_000 from t', 'select ?, ?, ?, ? from t'],
    ["select interval '2 days' from t", 'select interval ? from t'],
    ["select 'a'\n'b' from t", 'select ? ? from t'],
  ]);
  verify('mysql', [
    ['select "text", "it""s", _utf8mb4\'x\' from t', 'select ?, ?, _utf8mb4? from t'],
    [String.raw`select 'a\nb', 'end\\' from t`, 'select ?, ? from t'],
    ["select 0xFF, x'4D', b'01' from t", 'select ?, ?, ? from t'],
    ['select interval 5 day from t', 'select interval ? day from t'],
  ]);
  verify('mssql', [
    ["select N'x', $5.00, $1,000, 0xAB from t", 'select ?, ?, ?,?, ? from t'],
    ['select "text", "it""s" from t', 'select ?, ? from t'],
    [String.raw`select 'C:\' from t`, 'select ? from t'],
  ]);
  for (const dialect of ['sqlite', 'turso'] as const) {
    verify(dialect, [
      ["select x'ab', 0xAB, 1_000 from t", 'select ?, ?, ? from t'],
      [String.raw`select 'C:\' from t`, 'select ? from t'],
    ]);
  }
});

Deno.test('literals inside a view and a policy become question marks', () => {
  verify('postgres', [
    [
      `create or replace view v with (security_invoker = true, check_option = local) as select 'x' as a`,
      'create or replace view v with (security_invoker = ?, check_option = ?) as select ? as a',
    ],
    [
      `create policy p on "app"."members" for select to app using (tenant = 'x' and level > 3)`,
      'create policy p on "app"."members" for select to app using (tenant = ? and level > ?)',
    ],
    [
      `alter policy p on "app"."members" using (tenant = 'x')`,
      'alter policy p on "app"."members" using (tenant = ?)',
    ],
    [
      'alter view v set (security_barrier = yes, check_option = local)',
      'alter view v set (security_barrier = ?, check_option = ?)',
    ],
    [
      'create view v with (a = (1), b = local, c = "local", d) as select (a) from t',
      'create view v with (a = (?), b = ?, c = ?, d) as select (a) from t',
    ],
  ]);
  for (const dialect of dialects) {
    verify(dialect, [["create view v as select 'x' as a", 'create view v as select ? as a']]);
  }
});

Deno.test('comments leave the text', () => {
  for (const dialect of dialects) {
    verify(dialect, [
      ['/* first */ select a -- line\n from t /* last */', 'select a from t'],
      ["select a/*'*/from t -- '", 'select a from t'],
      ['select 1 --\r\n from t', 'select ? from t'],
    ]);
  }
  for (const dialect of ['postgres', 'mssql'] as const) {
    verify(dialect, [
      ["select a /* one /* two ' */ still */ from t", 'select a from t'],
      ['select a /* one /* two */ from t', undefined],
    ]);
  }
  verify('mysql', [
    ['select a # line\n from t', 'select a from t'],
    ['select /*+ MAX_EXECUTION_TIME(5) */ a from t', 'select a from t'],
  ]);
});

Deno.test('quoted names keep a quote inside', () => {
  verify('postgres', [['select "a""b", """c" from "it\'s"', 'select "a""b", """c" from "it\'s"']]);
  verify('mysql', [['select `a``b` from `it\'s "t"`', 'select `a``b` from `it\'s "t"`']]);
  verify('mssql', [["select [a]]b] from [it's]", "select [a]]b] from [it's]"]]);
  for (const dialect of ['sqlite', 'turso'] as const) {
    verify(dialect, [
      ['select t."a""b", `c``d`, [e\'f] from t', 'select t."a""b", `c``d`, [e\'f] from t'],
    ]);
  }
});

Deno.test('arrays, JSON paths and casts read as SQL', () => {
  verify('postgres', [
    [
      `select a[1], a[1:2], '{1,2}'::int[], b -> 'k' ->> 'v', b #>> '{a,b}', b ? 'k', b ?| $1 from t`,
      `select a[?], a[?:?], ?::int[], b -> ? ->> ?, b #>> ?, b ? ?, b ?| $1 from t`,
    ],
    [
      `select cast('5' as numeric(10, 2)), array[1, $1]::text[] from t where x = any($2)`,
      `select cast(? as numeric(?, ?)), array[?, $1]::text[] from t where x = any($2)`,
    ],
  ]);
  verify('mysql', [["select a->>'$.b', @total := 5 from t", 'select a->>?, @total := ? from t']]);
  verify('mssql', [
    [
      "select json_value(a, '$.b'), geometry::Parse('x') from #t",
      'select json_value(a, ?), geometry::Parse(?) from #t',
    ],
  ]);
  verify('sqlite', [["select a ->> '$.b' from t", 'select a ->> ? from t']]);
});

Deno.test('a double-quoted word that SQLite can read as a string becomes a question mark', () => {
  const cases: Case[] = [
    // A name of another table is no name here.
    [
      'insert into "app__members" ("id", "name") values (1, "status")',
      'insert into "app__members" ("id", "name") values (?, ?)',
    ],
    [
      'insert into "app__members" ("name") values ("name")',
      'insert into "app__members" ("name") values (?)',
    ],
    [
      'select "id" from "app__members" where "name" = "app__teams" or "name" = "status"',
      'select "id" from "app__members" where "name" = ? or "name" = ?',
    ],
    [
      'update "app__members" set "name" = "status", "team_id" = "id" where "id" = 2',
      'update "app__members" set "name" = ?, "team_id" = "id" where "id" = ?',
    ],
    [
      'delete from "app__members" where "name" = "status"',
      'delete from "app__members" where "name" = ?',
    ],
    ['create view "v" as select "status" as "x"', 'create view "v" as select ? as "x"'],
    ['values ("status")', 'values (?)'],
    ['select "id"', 'select ?'],
    ['select "id", (select 1 from "app__teams")', 'select ?, (select ? from "app__teams")'],
    ['select "name", "it""s", "" from t', 'select ?, ?, ? from t'],
    ['select "id" from "app__members" limit "id"', 'select "id" from "app__members" limit ?'],
    [
      'select "id" from "app__members" where "name" is distinct from "Anna"',
      'select "id" from "app__members" where "name" is distinct from ?',
    ],
    // With two tables only a name behind its table is sure.
    [
      'select "app__members"."id", "status" from "app__members" join "app__teams" on "status" = 1',
      'select "app__members"."id", ? from "app__members" join "app__teams" on ? = ?',
    ],
    // `returning` reads the table of the command, and not the one of its `select`.
    [
      'insert into "app__members" ("name") select "status" from "app__teams" returning "status", "id"',
      'insert into "app__members" ("name") select "status" from "app__teams" returning ?, "id"',
    ],
    [
      'delete from "app__members" returning lower("name") as "status"',
      'delete from "app__members" returning lower("name") as "status"',
    ],
    // These words are no keywords here.
    [
      'select "Anna" as materialized from "app__members"',
      'select ? as materialized from "app__members"',
    ],
    ['select "Anna" as not from "app__members"', 'select ? as not from "app__members"'],
    ['select "id", "Anna" as (1) from "app__members"', 'select "id", ? as (?) from "app__members"'],
    [
      'select with, "id", "app__members" as materialized from "app__members"',
      'select with, "id", ? as materialized from "app__members"',
    ],
    [
      'insert into "app__members" ("id") select 1 from "a`b" join t on conflict and "name" = 1',
      'insert into "app__members" ("id") select ? from "a`b" join t on conflict and ? = ?',
    ],
    [
      'select "id" from (select "id" union from "app__members") "t"',
      'select ? from (select "id" union from "app__members") "t"',
    ],
    ['select "Anna" from t where view "Anna"', 'select ? from t where view ?'],
    // The engine refuses these, but the span of the error has the statement.
    ['select 1 from (t join u on view "Anna")', 'select ? from (t join u on view ?)'],
    ['select 1 from t join u on t.a = u.a "Anna"', 'select ? from t join u on t.a = u.a ?'],
    ['select 1 from t join u using (a) "Anna"', 'select ? from t join u using (a) ?'],
    ['select 1 in (with, "Anna" as (1))', 'select ? in (with, ? as (?))'],
    // Turso needs no `where` before `on conflict`.
    [
      'insert into "app__members" ("id") select "id" from "app__teams" on conflict ("id") do nothing',
      'insert into "app__members" ("id") select "id" from "app__teams" on conflict ("id") do nothing',
    ],
    ['with "Anna" as not (select 1) select 1', 'with ? as not (select ?) select ?'],
    ['insert into "app__members" "Anna" values (1)', 'insert into "app__members" ? values (?)'],
    ['update "app__members" "Anna" set "name" = 1', 'update "app__members" ? set "name" = ?'],
    [
      'insert into "app__members" ("id", "Anna" + 1)',
      'insert into "app__members" ("id", ? + ?)',
    ],
    ['insert into "app__members" ("id") "Anna"', 'insert into "app__members" ("id") ?'],
    [
      'insert into "app__members" ("id", 1 + "Anna")',
      'insert into "app__members" ("id", ? + ?)',
    ],
    // The inner query has no column with the name `END`.
    [
      'select "END" from (select case when 1 then 2 end from "app__teams") "t"',
      'select ? from (select case when ? then ? end from "app__teams") "t"',
    ],
    [
      'with `a``b` as (select 1 as "x") select "id" from "a`b"',
      'with `a``b` as (select ? as "x") select ? from "a`b"',
    ],
    // This query hides the table.
    [
      'with "app__members" as (select 1 as "x") select "name" from "app__members"',
      'with "app__members" as (select ? as "x") select ? from "app__members"',
    ],
    [
      'select "id" from "app__members" union select "id" from "app__teams" order by "status"',
      'select "id" from "app__members" union select "id" from "app__teams" order by ?',
    ],
    ['select 1 as "a\nb" from "app__members"', 'select ? as ? from "app__members"'],
    ['select "id") from "app__members"', 'select ?) from ?'],
  ];
  for (const dialect of ['sqlite', 'turso'] as const) {
    verify(dialect, cases);
    // Nobody named a table.
    assertEquals(
      cleanStatement('select "id", "m"."name" from "members" as "m"', dialect),
      'select ?, "m"."name" from "members" as "m"',
    );
  }
});

Deno.test('the statements that Drizzle writes for SQLite keep their names', () => {
  const members = sqliteTable('app__members', {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
    teamId: integer('team_id'),
  });
  const teams = sqliteTable('app__teams', { id: integer('id').primaryKey(), status: text() });
  const relations = defineRelations({ members, teams }, (r) => ({
    members: { team: r.one.teams({ from: r.members.teamId, to: r.teams.id }) },
    teams: { members: r.many.members() },
  }));
  const client = new DatabaseSync(':memory:');
  try {
    const db = drizzle({ client, relations });
    const short = db.$with('short').as(
      db.select({ id: members.id, size: sql<number>`length(${members.name})`.as('size') })
        .from(members),
    );
    const inner = db.select({ id: members.id, name: members.name }).from(members).as('inner');
    const lower = sql<string>`lower(${members.name})`.as('lower');
    const queries = [
      db.select().from(members).where(eq(members.name, 'Anna')).orderBy(desc(members.id)).limit(3),
      db.select({ lower, total: count(members.id) }).from(members).orderBy((row) => row.lower),
      db.select().from(alias(members, 'm')).innerJoin(teams, eq(members.teamId, teams.id)),
      db.with(short).select().from(short).where(gt(short.size, 3)),
      db.select().from(inner).where(eq(inner.name, 'Anna')),
      db.insert(members).values([{ id: 1, name: 'Anna' }, { id: 2, name: 'Clara' }])
        .onConflictDoUpdate({ target: members.id, set: { name: sql`excluded.name` } }).returning(),
      db.insert(members).select(
        db.select({ id: teams.id, name: teams.status, teamId: teams.id }).from(teams),
      ).returning({ id: members.id }),
      db.insert(members).select(
        db.select({ id: teams.id, name: teams.status, teamId: teams.id }).from(teams),
      ).onConflictDoUpdate({ target: members.id, set: { name: sql`excluded.name` } }).returning(),
      db.update(members).set({ name: 'Clara' }).where(eq(members.id, 1)).returning(),
      db.delete(members).where(eq(members.id, 1)).returning({ name: members.name }),
      db.query.teams.findMany({ with: { members: { where: { name: { like: 'A%' } }, limit: 2 } } }),
      db.select({ id: members.id }).from(members)
        .where(sql`${members.name} = ${'Anna'} or ${members.name} = ${sql.raw(`'Dora'`)}`
          .inlineParams()),
    ];
    for (const query of queries) {
      const { sql: statement } = query.toSQL();
      const text = statement.replaceAll(/'[^']*'|\b\d+\b/g, '?');
      verify('sqlite', [[statement, text]]);
      verify('turso', [[statement, text]]);
    }
  } finally {
    client.close();
  }
});

Deno.test('a statement that the grammar does not cover has no text', () => {
  const unknown: Case[] = [
    '',
    ' -- only a comment',
    'begin',
    'set a = b',
    'pragma key = value',
    'explain select a from t',
    'copy t from stdin',
    'exec p value',
    'execute p',
    'grant select on t to r',
    'create table t (a int)',
    'create role r login',
    'create',
    'select a from t; set a = b',
    'select 12abc from t',
    'select 1.2.3 from t',
    "select 1'x' from t",
    "select 'open from t",
    'select "open from t',
    'select a /* open from t',
    'select a -- line\r still the line from t',
    'select {d a} from t',
    'select naïve from t',
    'select a\u00a0from t',
    'select a\0 from t',
    'select a \\ b from t',
    'select set role value from t',
  ].map((statement) => [statement, undefined]);
  for (const dialect of dialects) verify(dialect, unknown);
  verify('postgres', [
    // A server setting decides where this string ends.
    [String.raw`select 'a\' from t`, undefined],
    [String.raw`select 'a\', ' from t`, undefined],
    [String.raw`select E'a\' from t`, undefined],
    ['select $tag$ open $TAG$ from t', undefined],
    ['select `a` from t', undefined],
    ['select $1a from t', undefined],
  ]);
  verify('mysql', [
    [String.raw`select 'a\' from t`, undefined],
    [String.raw`select "a\" from t`, undefined],
    // The server runs this comment.
    ['select /*!50000 value */ a from t', undefined],
    ['select /*M! value */ a from t', undefined],
    ['select 1 --value', undefined],
    ['select $$value$$ from t', undefined],
  ]);
  verify('mssql', [
    ['select a from t exec p value', undefined],
    ['select a from t set language value', undefined],
    ['select a from t set language [value]', undefined],
    ['select 1 set (a = value)', undefined],
    ['update t set a = 1 set (b = value)', undefined],
    ['with q as (select 1) select 1 set b = value', undefined],
    // A batch needs no semicolon between its statements.
    ...[
      'alter login value disable',
      'backup database value to disk = 1',
      'begin tran value',
      'commit tran value',
      'create login value with check_policy = off',
      'dbcc checkdb(value)',
      'declare value cursor for select 1',
      'deny select on t to value',
      'grant select on t to value',
      'open value',
      'revoke select on t to value',
      'rollback tran value',
      'save transaction value',
      'use value',
    ].map((next): Case => [`select a from t ${next}`, undefined]),
    ['select $ from t', undefined],
  ]);
  for (const dialect of ['sqlite', 'turso'] as const) {
    verify(dialect, [
      ['select $a::b(value) from t', undefined],
      ['select :a(value) from t', undefined],
      ['select #a from t', undefined],
    ]);
  }
});

Deno.test('a long statement ends at a token with a mark', () => {
  const row = `($1, 'value'), `;
  const text = cleanStatement(`insert into t (a, b) values ${row.repeat(2000)}($1, 5)`, 'postgres');
  assert(text);
  assert(text.length <= 4096 && text.length > 4000, String(text.length));
  assert(
    /^insert into t \(a, b\) values (?:\(\$1, \?\), )*(?:\((?:\$1(?:,(?: \?\)?)?)?)?)? ?…$/.test(
      text,
    ),
  );
  // The part after the cut still has to be known.
  assertEquals(
    cleanStatement(`insert into t values ${row.repeat(2000)}($1, 'open`, 'postgres'),
    undefined,
  );
  // A statement of the full length has no mark, and one character more has it.
  for (const item of ['a,', 'a, ']) {
    const list = `select ${item.repeat(1300)}`;
    const fits = list.padEnd(4096, 'b');
    assert(cleanStatement(fits, 'postgres') === fits, item);
    assert(cleanStatement(`${fits}b`, 'postgres') === `${list.trimEnd()} …`, item);
  }
  const name = `"${'n'.repeat(5000)}"`;
  assertEquals(cleanStatement(`select a, ${name}, b from t`, 'postgres'), 'select a, …');
  assertEquals(
    cleanStatement(`select '${'x'.repeat(100_000)}' from t`, 'mysql'),
    'select ? from t',
  );
});

/** Repeatable random numbers, so that a failure names its seed. */
function random(seed: number) {
  return (limit: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % limit;
  };
}

Deno.test('no value of the input appears in the text', () => {
  const doubled = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const safe = (value: string) => doubled(value.replaceAll('\\', '\\\\'));
  const literals: Record<SpaceDialect, ReadonlyArray<(value: string) => string>> = {
    postgres: [
      safe,
      (value) => `E'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`,
      (value) => `$q$${value.replaceAll('$', '')}$q$`,
      (value) => `$$${value.replaceAll('$', '')}$$`,
      (value) => `N${safe(value)}::text`,
      (value) => `/* ${value.replaceAll(/[*/]/g, '')} /* ${value.replaceAll(/[*/]/g, '')} */ */ 1`,
    ],
    mysql: [
      safe,
      (value) => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '""')}"`,
      (value) => `_utf8mb4${safe(value)}`,
      (value) => `1 # ${value.replaceAll(/[\r\n]/g, '')}\n`,
    ],
    mssql: [
      doubled,
      (value) => `N${doubled(value)}`,
      (value) => `"${value.replaceAll('"', '""')}"`,
    ],
    sqlite: [doubled, (value) => `"${value.replaceAll('"', '""')}"`],
    turso: [doubled, (value) => `"${value.replaceAll('"', '""')}"`],
  };
  const everywhere: ReadonlyArray<(value: string) => string> = [
    (value) => `/* ${value.replaceAll(/[*/]/g, '')} */ 1`,
    (value) => `1 -- ${value.replaceAll(/[\r\n]/g, '')}\n`,
  ];
  const shapes = [
    (v: () => string) => `select a, ${v()} from t where b = ${v()} and c in (${v()}, ${v()})`,
    (v: () => string) => `insert into t (a, b) values (${v()}, ${v()}), (${v()}, ${v()})`,
    (v: () => string) => `update t set a = ${v()}, b = coalesce(b, ${v()}) where c <> ${v()}`,
    (v: () => string) => `delete from t where a like ${v()} or b between ${v()} and ${v()}`,
    (v: () => string) => `with q as (select ${v()} as a) select * from q where a = ${v()}`,
    (v: () => string) => `create view v as select ${v()} as a from t where b = ${v()}`,
    (v: () => string) => `select a from t where b = ${v()}; select ${v()} from t`,
  ];
  // Characters that open, close or hide something in at least one dialect.
  const noise = ["'", '"', '`', '\\', '--', '/', '*', '#', '$', ';', '\n', ' ', '?', '[', ']', '{'];
  for (let seed = 0; seed < 4000; seed++) {
    const pick = random(seed);
    const dialect = dialects[seed % dialects.length];
    const markers: string[] = [];
    const value = () => {
      const marker = `m${pick(1e9).toString(36)}z${markers.length}k`;
      markers.push(marker);
      let text = marker;
      for (let i = pick(6); i; i--) {
        const extra = noise[pick(noise.length)];
        text = pick(2) ? text + extra : extra + text;
      }
      const forms = [...literals[dialect], ...everywhere];
      return forms[pick(forms.length)](text);
    };
    const statement = shapes[pick(shapes.length)](value);
    const text = cleanStatement(statement, dialect);
    assert(text, `${seed} ${dialect}: ${statement}`);
    for (const marker of markers) assertFalse(text.includes(marker), `${seed}: ${statement}`);
  }
});

Deno.test('no number of the input appears in the text', () => {
  for (let seed = 0; seed < 1000; seed++) {
    const pick = random(seed);
    const digits = String(1e8 + pick(8e8));
    const forms = [
      digits,
      `${digits}.5`,
      `.${digits}`,
      `1.${digits}`,
      `${digits}e3`,
      `0x${digits}`,
    ];
    const number = forms[pick(forms.length)];
    for (const dialect of dialects) {
      const text = cleanStatement(`select a from t where b = ${number} and c>${number}`, dialect);
      assertEquals(text, 'select a from t where b = ? and c>?', `${dialect}: ${number}`);
    }
  }
});

Deno.test('what the SQLite engine reads as a value never appears in the text', () => {
  const db = new DatabaseSync(':memory:');
  const parts = [
    "'",
    "'",
    "'",
    '"',
    '"',
    '`',
    '[',
    ']',
    '--',
    '/*',
    '*/',
    '\n',
    '\r',
    ' ',
    ',',
    '||',
    '\\',
    '$',
    ':',
    '#',
    'x',
    'as ',
    '1',
    ';',
    ...Array<string>(6).fill('marker'),
  ];
  let values = 0;
  try {
    for (let seed = 0; seed < 100_000; seed++) {
      const pick = random(seed);
      let statement = 'select ';
      for (let i = 3 + pick(6); i; i--) {
        const part = parts[pick(parts.length)];
        statement += part === 'marker' ? `m${i}k` : part;
      }
      let row: Record<string, unknown> | undefined;
      try {
        row = db.prepare(statement).get() as Record<string, unknown> | undefined;
      } catch {
        continue;
      }
      // The database has no names, so a marker in the result comes from a literal.
      const result = Object.values(row ?? {}).join();
      const text = cleanStatement(statement, 'sqlite');
      for (const [marker] of result.matchAll(/m\dk/g)) {
        values++;
        assertFalse(text?.includes(marker), `${seed}: ${statement} => ${text}`);
      }
    }
  } finally {
    db.close();
  }
  assert(values > 300, String(values));
});

Deno.test('a double-quoted word stays only when the SQLite engine reads it as a name', () => {
  // With this option the engine reads a double-quoted word as a string when no name fits.
  const db = new DatabaseSync(':memory:', { enableDoubleQuotedStringLiterals: true });
  const relations = new Map([
    ['a', new Set(['id', 'name', 'team'])],
    ['b', new Set(['id', 'label', 'status'])],
  ]);
  const accepted = (statement: string) => {
    db.exec('begin');
    try {
      db.prepare(statement).all();
      return true;
    } catch {
      return false;
    } finally {
      db.exec('rollback');
    }
  };
  const parts = (statement: string) => statement.match(/'[^']*'|"[^"]*"|\w+|[^\s\w]/g) ?? [];
  const names = ['id', 'name', 'team', 'label', 'status', 'a', 'b', 'q', 'x'];
  let shown = 0;
  let hidden = 0;
  try {
    db.exec(`create table a (id integer primary key, name text, team text);
      create table b (id integer primary key, label text, status text);
      insert into a values (1, 'n', 't'); insert into b values (1, 'l', 's')`);
    for (let seed = 0; seed < 15_000; seed++) {
      const pick = random(seed);
      const one = <T>(list: readonly T[]) => list[pick(list.length)];
      const word = () => `"${one(names)}"`;
      const table = () => one(['"a"', '"a"', '"b"', '"q"', 'b', '"A"', 'main."a"']);
      const test = () =>
        one([
          `${word()} = 'v'`,
          `${word()} is distinct from ${word()}`,
          `lower(${word()}) in (${word()}, 'v')`,
        ]);
      const items = () =>
        Array.from(
          { length: 1 + pick(3) },
          () =>
            one([
              word(),
              word(),
              test(),
              `${word()} as ${word()}`,
              `${word()} ${word()}`,
              '1',
              '*',
            ]),
        )
          .join(', ');
      const select = (depth: number): string => {
        const from = depth && !pick(4) ? `(${select(depth - 1)})` : table();
        const alias = one(['', '', ` ${word()}`, ` as ${word()}`]);
        const join = one(['', '', '', ` join ${table()} on ${test()}`, `, ${table()}`]);
        const where = depth && !pick(4) ? `${word()} in (${select(depth - 1)})` : test();
        return [
          `select ${one(['', 'distinct '])}${items()}`,
          pick(6) ? ` from ${from}${alias}${join}` : '',
          pick(2) ? ` where ${where}` : '',
          pick(4) ? '' : ` group by ${word()} having ${test()}`,
          pick(8) ? '' : ` union select ${items()} from ${table()}`,
          pick(3) ? '' : ` order by ${one([word(), test()])}`,
        ].join('');
      };
      const statement = one([
        () => select(2),
        () => select(2),
        () => `with ${one(['"q"', '"a"', '"q" ("x")'])} as (${select(1)}) ${select(1)}`,
        () => `values (${word()}, ${test()})`,
        () => `insert into "a" ("name", "team") values (${word()}, ${test()}) returning ${items()}`,
        () =>
          `insert into "a" ("name") select ${word()} from ${table()} where ${test()} returning ${items()}`,
        () =>
          `insert into "a" ("id") values (1) on conflict ("id") do update set "name" = ${word()} where ${test()} returning ${items()}`,
        () =>
          `update "a" set "name" = ${word()}, "team" = ${test()}${
            one(['', ` from ${table()}`])
          } where ${test()} returning ${items()}`,
        () => `delete from "a" where ${test()} returning ${items()}`,
      ])();
      const text = cleanStatement(statement, 'sqlite', relations);
      assert(text, `${seed}: ${statement}`);
      if (!accepted(statement)) continue;
      const [before, after] = [parts(statement), parts(text)];
      assertEquals(before.length, after.length, `${seed}: ${statement} => ${text}`);
      // Backticks never hold a string. The engine refuses them for a word that is no name.
      const strict = before.map((part, index) => {
        if (!part.startsWith('"')) return part;
        if (after[index] === '?') return hidden++, part;
        return shown++, part.replaceAll('"', '`');
      }).join(' ');
      assert(accepted(strict), `${seed}: ${statement} => ${text}`);
    }
  } finally {
    db.close();
  }
  assert(shown > 10_000 && hidden > 10_000, `${shown} ${hidden}`);
});
