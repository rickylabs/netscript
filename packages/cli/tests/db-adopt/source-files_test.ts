/** Reading of `space.ts`, `schema.ts` and migrations without running them. */
import { assertEquals } from '@std/assert';
import {
  findReferencedSchemas,
  parseDrizzleSchemaTables,
  parseMigrationsModuleDetailed,
  parseSpaceFile,
} from '../../src/kernel/adapters/database/drizzle/fast-schema-parser.ts';
import { maskSql, maskTypeScript } from '../../src/kernel/adapters/database/drizzle/source-text.ts';

const space = (options: string): string =>
  `import { defineDbSpace } from '@netscript/database-drizzle';
export const appSpace = defineDbSpace('public', {${options}});
`;

Deno.test('the names of a space come from its own options', () => {
  const names = (source: string) => {
    const { id, dependsOn, unmanagedTables, problems } = parseSpaceFile(source);
    assertEquals(problems, []);
    return [id, dependsOn, unmanagedTables];
  };
  assertEquals(
    names(`// defineDbSpace('no', { unmanagedTables: ['no'] })
const text = "defineDbSpace('no', { unmanagedTables: ['no'] })";
const pattern = /defineDbSpace\\('no'/;
const other = { unmanagedTables: ['no'], dependsOn: ['no'] };
export const appSpace = defineDbSpace(/* id */ 'public', {
  /* unmanagedTables: ['no'] */
  rls: { enabled: false, unmanagedTables: ['no'] },
  'unmanagedTables': ['Audit Log', /* 'no' */ "it's", \`a, b]\`, 'caf\\u00e9',] as const, // 'no'
  dependsOn: ['ns_auth'],
});`),
    ['public', ['ns_auth'], ['Audit Log', "it's", 'a, b]', 'café']],
  );
  assertEquals(names(space('')), ['public', [], []]);
  assertEquals(names(space('unmanagedTables: []')), ['public', [], []]);
  assertEquals(names(space(`...base, dependsOn: [], unmanagedTables: ['Audit']`)), [
    'public',
    [],
    ['Audit'],
  ]);
});

Deno.test('a setting of a space that is not written as text is a problem', () => {
  const names = (option: string, text: string): string =>
    `The names in \`${option}\` are not written as text: \`${text}\`. ` +
    `Write them in the options of the space, such as \`${option}: ['name']\`.`;
  const cases: readonly (readonly [source: string, problems: readonly string[]])[] = [
    ...[
      `[true ? 'Legacy' : 'Audit']`,
      `['Audit', ...others]`,
      `['Audit' + suffix]`,
      '[`${prefix}_audit`]',
      `['Audit'].filter(Boolean)`,
      `others`,
    ].map((text) => [space(`unmanagedTables: ${text}`), [names('unmanagedTables', text)]] as const),
    [space('unmanagedTables'), [names('unmanagedTables', 'unmanagedTables')]],
    ...['get', 'set', 'async', '*', 'async *', 'async*'].map((prefix) => {
      const member = `${prefix} unmanagedTables() { return ['Audit']; }`;
      return [space(member), [names('unmanagedTables', member)]] as const;
    }),
    [space(`dependsOn: [], get 'dependsOn'() { return []; }`), [
      names('dependsOn', `get 'dependsOn'() { return []; }`),
    ]],
    [space(`get [NAME]() { return []; }, dependsOn: []`), [
      names('unmanagedTables', 'get [NAME]() { return []; }'),
    ]],
    [space(`get: 1, set() {}, async, unmanagedTables: ['Audit']`), []],
    [space(`dependsOn: [AUTH], unmanagedTables: []`), [names('dependsOn', '[AUTH]')]],
    [space(`unmanagedTables: ['Audit'], ...others, dependsOn: []`), [
      names('unmanagedTables', '...others'),
    ]],
    [`defineDbSpace(ID, { dependsOn: [] });`, [
      "The ID of the space is not written as text. Write it as text, such as `defineDbSpace('app', …)`.",
    ]],
    [`defineDbSpace('app', options);`, [
      'The options of `defineDbSpace` are not written in the call.',
    ]],
    [`export { appSpace } from './other.ts';`, [
      'The file has no call of `defineDbSpace`. It needs one.',
    ]],
    [`defineDbSpace('a', {});\ndefineDbSpace('b', {});`, [
      'The file has more than one call of `defineDbSpace`. It needs one.',
    ]],
  ];
  for (const [source, problems] of cases) {
    assertEquals(parseSpaceFile(source).problems, problems, source);
  }
});

Deno.test('a table in a string or in a comment of the schema does not count', () => {
  assertEquals(
    parseDrizzleSchemaTables(`
// pgTable('commented', { id: integer('id') })
export const people = pgTable('Company.People', {
  id: integer('id').primaryKey(),
  boss: integer('boss, id'),
  note: text('note').default("pgTable('phantom', { id: integer('id') })"),
  raw: text().default(sql\`'pgTable("phantom", { id: text("id") })'\`),
  /* gone: text('gone'), */
}, (t) => [index('by, name').on(t.note)]);
export const other = appSchema.table("other", { "a b": text() });
`),
    new Map([
      ['Company.People', new Set(['id', 'boss, id', 'note', 'raw'])],
      ['other', new Set(['a b'])],
    ]),
  );
});

Deno.test('a reference in SQL has a schema only when the statement names one', () => {
  assertEquals(
    [...findReferencedSchemas(
      [
        `ALTER TABLE "x" ADD FOREIGN KEY ("a") REFERENCES "Company.People"("id");`,
        `-- REFERENCES comment.t (id)\n/* REFERENCES block.t /* nested */ REFERENCES block.t */`,
        `ALTER TABLE t ALTER a SET DEFAULT 'it''s REFERENCES text.t (id)';`,
        `CREATE FUNCTION f() RETURNS text AS $body$ REFERENCES body.t (id) $body$;`,
        `ALTER TABLE "REFERENCES named.t" ADD COLUMN "b""c" int REFERENCES "People"(id);`,
        `ALTER TABLE t ADD FOREIGN KEY (a) REFERENCES "ns_auth"."auth_users"("id");`,
        `ALTER TABLE t ADD FOREIGN KEY (a) references other . "x" (id);`,
      ],
      `// from '../commented/schema.ts'
const text = "from '../text/schema.ts'";
import { users } from '../ns_users/schema.ts';`,
    )].sort(),
    ['ns_auth', 'ns_users', 'other'],
  );
});

Deno.test('a mask keeps each position and the code inside of a template', () => {
  const source = "a('x{'); b(`t ${c({ d: '}' })} e`); // f\nconst g = h / 2; /[/'\"]/.exec('i');";
  const mask = maskTypeScript(source);
  assertEquals(
    mask,
    "a('  '); b(`  ${c({ d: ' ' })}  `);     \nconst g = h / 2; /     /.exec(' ');",
  );
  assertEquals(
    maskSql(`a "b ""c" 'd''e' E'f\\'g' $$h$$ $1 --i\n/*j*/k`),
    [
      `a "  "" " ' '' ' E'    ' $$ $$ $1    \n     k`,
    ][0],
  );
});

Deno.test('a migration keeps its text, and an entry that is not text is counted', () => {
  const sql = `CREATE TABLE "a" (b jsonb DEFAULT '{}'); -- ]\\n "quoted"\n`;
  const { entries, malformedCount } = parseMigrationsModuleDetailed(
    `export const migrations: readonly SpaceMigration[] = [
  { id: "0001_init", sql: ${JSON.stringify(sql)}, digest: "d" },
  { id: '0002_next', sql: '\\\\n', digest: "d" }, // {
  { id: '0003_code', sql: read('./0003.sql'), digest: "d" },
];`,
  );
  assertEquals(entries.map((entry) => entry.sql), [sql, '\\n']);
  assertEquals(malformedCount, 1);
});
