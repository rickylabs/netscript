import { assert, assertEquals, assertFalse, assertRejects } from '@std/assert';
import { sql } from 'drizzle-orm';
import { integer, pgSchema, text } from 'drizzle-orm/pg-core';
import * as sqlite from 'drizzle-orm/sqlite-core';
import type { MeterPort } from '@netscript/telemetry';
import { defineDbSpace } from '../mod.ts';
import {
  databaseTelemetry,
  type DbInstrumentation,
  type DbTelemetryOptions,
  instrument,
} from '../src/telemetry/mod.ts';

const ENVIRONMENT = [
  'NETSCRIPT_ENV',
  'DENO_ENV',
  'NODE_ENV',
  'ASPIRE_ENVIRONMENT',
  'DOTNET_ENVIRONMENT',
  'ASPNETCORE_ENVIRONMENT',
];
const statement = `select "id" from "app"."members" where "name" = $1 and "city" = 'Basel'`;
const scope = { rlsActive: false, txDepth: 0, statement, dialect: 'postgres' } as const;
const cleaned = 'select "id" from "app"."members" where "name" = $1 and "city" = ?';

function within<T>(environment: Record<string, string>, work: () => T): T {
  const before = ENVIRONMENT.map((name) => [name, Deno.env.get(name)] as const);
  try {
    for (const name of ENVIRONMENT) {
      if (name in environment) Deno.env.set(name, environment[name]);
      else Deno.env.delete(name);
    }
    return work();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}
const inDevelopment = <T>(work: () => T) => within({ NETSCRIPT_ENV: 'development' }, work);

function recording(overrides: Partial<DbTelemetryOptions> = {}) {
  const spans: Array<{ name: string; attributes: Record<string, unknown>; events: unknown[] }> = [];
  const others: unknown[] = [];
  const instrumentOf = (name: string) => ({
    record: (value: number, attributes: unknown) => others.push([name, value, attributes]),
    add: (value: number, attributes: unknown) => others.push([name, value, attributes]),
    addCallback: () => {},
    removeCallback: () => {},
  });
  const meter: MeterPort = {
    getMeter: () => ({
      createCounter: instrumentOf,
      createHistogram: instrumentOf,
      createObservableGauge: instrumentOf,
    }),
    forceFlush: () => {},
  };
  const options: DbTelemetryOptions = {
    target: 'main',
    database: 'app',
    operations: [{
      name: 'members.read',
      space: 'app',
      namespace: 'app',
      collection: 'members',
      operation: 'SELECT',
    }],
    meter,
    tracer: {
      startSpan(name, { attributes }) {
        const events: unknown[] = [];
        spans.push({ name, attributes: { ...attributes }, events });
        return {
          setAttribute: (key, value) => events.push([key, value]),
          recordException: (exception) => events.push(exception),
          setStatus: (status) => events.push(status),
          end: () => {},
        };
      },
    },
    log: (record) => void others.push(record),
    ...overrides,
  };
  return { options, spans, others };
}

const read = (db: DbInstrumentation, given: Parameters<DbInstrumentation['observe']>[1] = scope) =>
  db.observe('members.read', given, () => Promise.resolve(1));

Deno.test('a span carries the statement without its values in development', async () => {
  const out = recording();
  const db = inDevelopment(() => instrument(out.options));
  await read(db);
  assertEquals(out.spans[0].attributes['db.query.text'], cleaned);
  // The summary keeps its bounded form.
  assertEquals(out.spans[0].name, 'SELECT members');
});

Deno.test('the binding of a driver connection carries the same text', async () => {
  const out = recording();
  const connection = inDevelopment(() => instrument(out.options)).connection();
  await connection.run('members.read', scope, () => {
    connection.plugin.onQueryStart!(
      {
        sql: statement,
        host: 'h',
        database: 'd',
        prepared: true,
        paramCount: 1,
      } as Parameters<NonNullable<typeof connection.plugin.onQueryStart>>[0],
    );
    return Promise.resolve();
  });
  assertEquals(out.spans.map((span) => span.attributes['db.query.text']), [cleaned]);
});

Deno.test('no other environment has the statement', async () => {
  const environments: Record<string, string>[] = [
    {},
    { NETSCRIPT_ENV: '' },
    { NETSCRIPT_ENV: 'production' },
    { NETSCRIPT_ENV: 'staging' },
    { DENO_ENV: 'development' },
    { NETSCRIPT_ENV: 'development', DENO_ENV: 'production' },
    { NETSCRIPT_ENV: 'development', ASPIRE_ENVIRONMENT: 'Production' },
  ];
  for (const environment of environments) {
    for (const queryText of [undefined, true, false]) {
      const out = recording({ queryText });
      const db = within(environment, () => instrument(out.options));
      // The decision stands, also when the environment changes later.
      await inDevelopment(() => read(db));
      assertEquals(Object.keys(out.spans[0].attributes), [
        'db.system.name',
        'netscript.db.target',
        'netscript.db.space',
        'db.operation.name',
        'db.namespace',
        'db.collection.name',
        'db.query.summary',
        'netscript.db.rls_active',
        'netscript.db.tx_depth',
      ], JSON.stringify(environment));
    }
  }
});

Deno.test('the option leaves the statement out in development', async () => {
  const out = recording({ queryText: false });
  await read(inDevelopment(() => instrument(out.options)));
  assertFalse('db.query.text' in out.spans[0].attributes);
});

Deno.test('a span without the text costs no look at the statement', async () => {
  let looks = 0;
  const watched = {
    rlsActive: false,
    txDepth: 0,
    get statement() {
      looks++;
      return statement;
    },
    get dialect() {
      looks++;
      return 'postgres' as const;
    },
  };
  await read(within({}, () => instrument(recording().options)), watched);
  await read(inDevelopment(() => instrument(recording({ queryText: false }).options)), watched);
  assertEquals(looks, 0);
  await read(inDevelopment(() => instrument(recording().options)), watched);
  assertEquals(looks, 2);
});

Deno.test('a statement that nobody can read safely leaves the span without text', async () => {
  const out = recording();
  const db = inDevelopment(() => instrument(out.options));
  await read(db, { ...scope, statement: String.raw`select 'Basel\' from t` });
  await read(db, { ...scope, statement: undefined });
  await read(db, { ...scope, dialect: undefined });
  await read(db, { ...scope, dialect: 'oracle' as 'postgres' });
  assertEquals(out.spans.length, 4);
  for (const span of out.spans) assertFalse('db.query.text' in span.attributes);
});

Deno.test('metrics, logs and the error path have no statement and no driver text', async () => {
  const out = recording();
  const db = inDevelopment(() => instrument(out.options));
  await read(db);
  const failure = Object.assign(new Error(`near 'Basel': ${statement}`), {
    code: '23505',
    statement,
  });
  await assertRejects(() => db.observe('members.read', scope, () => Promise.reject(failure)));
  assertEquals(out.spans[1].attributes['db.query.text'], cleaned);
  assertEquals(out.spans[1].events, [
    ['error.type', 'db.constraint.unique'],
    { name: 'db.constraint.unique', message: 'db.constraint.unique' },
    { code: 2 },
  ]);
  assert(out.others.length >= 4);
  for (const word of ['Basel', 'select "id"', 'db.query.text']) {
    assertFalse(JSON.stringify(out.others).includes(word), word);
  }
  assertFalse(JSON.stringify(out.spans).includes('Basel'));
});

const members = pgSchema('app').table('members', { id: integer('id'), name: text('name') });
const app = defineDbSpace('app', {
  schema: { members, note: 'no table' },
  migrations: [],
  dependsOn: [],
});

Deno.test('a project has telemetry in each environment, and one option turns it off', () => {
  const environments: Record<string, string>[] = [
    {},
    { NETSCRIPT_ENV: 'production' },
    { NODE_ENV: 'production' },
    { NETSCRIPT_ENV: 'development' },
  ];
  const start = (environment: Record<string, string>, options: { enabled?: boolean }) =>
    within(environment, () => databaseTelemetry({ target: 'main', spaces: [app], ...options }));
  for (const environment of environments) {
    assert(start(environment, {}));
    assert(start(environment, { enabled: true }));
    assertEquals(start(environment, { enabled: false }), undefined);
  }
  assertEquals(databaseTelemetry({ target: 'main', spaces: [] }), undefined);
});

Deno.test('a project does not have to name its queries', async () => {
  // Names of an existing database do not follow the rules for a new one.
  const telemetry = databaseTelemetry({ target: 'My-Shop', spaces: [app] })!;
  assertEquals(telemetry.operation!('app', 'SELECT', 'members'), 'app/SELECT/members');
  assertEquals(telemetry.operation!('app', 'SELECT', 'elsewhere'), 'app/SELECT/app');
  assertEquals(telemetry.operation!('other', 'SELECT', 'members'), undefined);
  const name = telemetry.operation!('app', 'INSERT', 'members')!;
  // Both handles of one definition close it, and a project can connect again.
  await telemetry.shutdown();
  await telemetry.shutdown();
  assertEquals(await telemetry.observe(name, scope, () => Promise.resolve(3)), 3);
  assertEquals(telemetry.snapshotMetrics().queries, 1);
  const several = [1, 2, 3].map((n) => telemetry.observe(name, scope, () => Promise.resolve(n)));
  assertEquals(await Promise.all(several), [1, 2, 3]);
});

Deno.test('views and their columns count as names', () => {
  const table = sqlite.sqliteTable('app__members', { id: sqlite.integer('id_column') });
  const view = sqlite.sqliteView('app__view').as((query) =>
    query.select({ id: table.id, total: sql<number>`count(*)`.as('total') }).from(table)
  );
  const space = { ...app, dialect: 'turso' as const, schema: { table, view } };
  const telemetry = databaseTelemetry({ target: 'main', spaces: [space] })!;
  assertEquals(telemetry.operation!('app', 'SELECT', 'app__view'), 'app/SELECT/app__view');
});
