import { assert, assertEquals, assertFalse } from '@std/assert';
import { DatabaseSync } from 'node:sqlite';
import type { SpaceDialect } from '../src/domain/space.ts';
import { cleanStatement } from '../src/telemetry/statement.ts';

type Case = readonly [statement: string, text: string | undefined];
const dialects = ['postgres', 'mysql', 'mssql', 'sqlite', 'turso'] as const;
const known = new Set(['id', 'name', 'app__members']);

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
  verify('sqlite', [
    ['select "a""b", `c``d`, [e\'f] from t', 'select "a""b", `c``d`, [e\'f] from t'],
  ]);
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

Deno.test('Turso shows a double-quoted word only when it is a name', () => {
  verify('turso', [
    [
      'select "id", "t"."other", 5 as "alias" from "app__members" as "t" where "name" = "Anna"',
      'select "id", "t"."other", ? as "alias" from "app__members" as "t" where "name" = ?',
    ],
    ['select "it""s", "" from t', 'select ?, ? from t'],
  ]);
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
    sqlite: [doubled],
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
