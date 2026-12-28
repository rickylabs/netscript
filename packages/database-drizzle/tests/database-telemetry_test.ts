import { assert, assertEquals, assertFalse, assertRejects, assertStrictEquals } from '@std/assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import { type Context, context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { fromFileUrl } from '@std/path';
import * as sqliteAdapter from '@netscript/database-drizzle-sqlite';
import * as tursoAdapter from '@netscript/database-drizzle-turso';
import { getTracer } from '@netscript/telemetry/tracer';
import { databaseTelemetry, instrument, type ObservedSpace } from '../src/telemetry/mod.ts';

const members = sqliteTable('app__members', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});
const teams = sqliteTable('app__teams', {
  id: integer('id').primaryKey(),
  status: text('status').notNull(),
});
const options = { schema: { members, teams }, migrations: [], dependsOn: [] };
const engines = {
  sqlite(environment: string | undefined) {
    const app = sqliteAdapter.defineDbSpace('app', options);
    const telemetry = started(environment, app);
    const main = sqliteAdapter.sqlite({ connection: ':memory:', telemetry });
    return sqliteAdapter.defineDatabase({ targets: { main }, spaces: { main: [app] } }).connect();
  },
  turso(environment: string | undefined) {
    const app = tursoAdapter.defineDbSpace('app', options);
    const telemetry = started(environment, app);
    const main = tursoAdapter.turso({ connection: ':memory:', telemetry });
    return tursoAdapter.defineDatabase({ targets: { main }, spaces: { main: [app] } }).connect();
  },
};

function started(environment: string | undefined, space: ObservedSpace) {
  const before = Deno.env.get('NETSCRIPT_ENV');
  try {
    if (environment) Deno.env.set('NETSCRIPT_ENV', environment);
    else Deno.env.delete('NETSCRIPT_ENV');
    return databaseTelemetry({ target: 'main', spaces: [space] });
  } finally {
    if (before === undefined) Deno.env.delete('NETSCRIPT_ENV');
    else Deno.env.set('NETSCRIPT_ENV', before);
  }
}

interface Seen {
  readonly name: string;
  readonly attributes: Record<string, unknown>;
  readonly text: unknown;
  readonly depth: unknown;
  readonly events: unknown[];
}

let spans: Seen[] = [];
// `getTracer` keeps its first tracer, so one recorder serves each test.
trace.setGlobalTracerProvider({
  getTracer: () => ({
    startSpan(name: string, options: { attributes: Record<string, unknown> }) {
      const events: unknown[] = [];
      const { attributes } = options;
      const { 'db.query.text': text, 'netscript.db.tx_depth': depth } = attributes;
      spans.push({ name, attributes, text, depth, events });
      return {
        setAttribute: (key: string, value: unknown) => events.push([key, value]),
        recordException: (exception: unknown) => events.push(exception),
        setStatus: () => {},
        end: () => {},
      };
    },
  }),
} as never);

async function run(
  engine: keyof typeof engines,
  environment: string | undefined,
): Promise<readonly Seen[]> {
  spans = [];
  await using db = await engines[engine](environment);
  await db.spaces.app.execute(async (d) => {
    await d.run(sql`create table app__members (id integer primary key, name text not null)`);
    await d.insert(members).values({ id: 1, name: 'Anna' });
    await Promise.all([
      d.select().from(members).where(eq(members.name, 'Anna')),
      d.select({ id: members.id }).from(members).where(sql`name = 'Basel' /* Bern */`),
    ]);
    await d.transaction(async (tx) => {
      await tx.update(members).set({ name: 'Clara' }).where(eq(members.id, 1));
      await tx.transaction((inner) => inner.delete(members).where(sql`${members.name} = 'Dora'`));
    });
    await assertRejects(() => d.run(sql`insert into app__members (id, name) values (1, 'Emil')`));
    await d.run(sql`pragma user_version = 4711`);
  });
  return spans;
}

for (const engine of ['sqlite', 'turso'] as const) {
  Deno.test(`${engine}: a project sees its statements, in a transaction and on an error`, async () => {
    const spans = await run(engine, 'development');
    assertEquals(spans.map(({ name, text, depth }) => [name, text, depth]), [
      ['OTHER app', undefined, 0],
      ['INSERT app__members', 'insert into "app__members" ("id", "name") values (?, ?)', 0],
      [
        'SELECT app__members',
        'select "id", "name" from "app__members" where "app__members"."name" = ?',
        0,
      ],
      ['SELECT app__members', 'select "id" from "app__members" where name = ?', 0],
      [
        'UPDATE app__members',
        'update "app__members" set "name" = ? where "app__members"."id" = ?',
        0,
      ],
      ['DELETE app__members', 'delete from "app__members" where "app__members"."name" = ?', 1],
      ['INSERT app__members', 'insert into app__members (id, name) values (?, ?)', 0],
      ['OTHER app', undefined, 0],
    ]);
    assertEquals(spans[6].events.length, 2);
    for (const value of ['Anna', 'Basel', 'Bern', 'Clara', 'Dora', 'Emil', '4711']) {
      assertFalse(JSON.stringify(spans).includes(value), value);
    }
  });

  Deno.test(`${engine}: outside development the same queries have a span without a text`, async () => {
    const inDevelopment = await run(engine, 'development');
    for (const environment of [undefined, 'production', 'staging']) {
      const spans = await run(engine, environment);
      assertEquals(
        spans.map(({ name, depth, events }) => ({ name, depth, events })),
        inDevelopment.map(({ name, depth, events }) => ({ name, depth, events })),
      );
      assertFalse(JSON.stringify(spans).includes('db.query.text'));
      for (const value of ['Anna', 'Basel', 'Bern', 'Clara', 'Dora', 'Emil', '4711']) {
        assertFalse(JSON.stringify(spans).includes(value), value);
      }
    }
  });
}

for (const engine of ['sqlite', 'turso'] as const) {
  Deno.test(`${engine}: a double-quoted value stays out, also when the engine refuses it`, async () => {
    spans = [];
    await using db = await engines[engine]('development');
    await db.spaces.app.execute(async (d) => {
      await d.run(sql`create table app__members (id integer primary key, name text not null)`);
      const read = d.select({ id: members.id }).from(members);
      const attempts = [
        () => d.run(sql`insert into app__members ("id", "name") values (1, "status")`),
        () => read.where(sql`${members.name} = "Anna"`),
        () => read.where(sql`${members.name} = "app__teams"`),
        () => d.run(sql`update app__members set "name" = "status" where "id" = 1`),
        () => d.run(sql`select "Anna" as materialized from "app__members"`),
      ];
      // Turso takes each word as a string. This SQLite refuses it, and the span has an error.
      for (const attempt of attempts) {
        if (engine === 'turso') await attempt();
        else await assertRejects(async () => await attempt());
      }
    });
    assertEquals(spans.slice(1).map(({ text }) => text), [
      'insert into app__members ("id", "name") values (?, ?)',
      'select "id" from "app__members" where "app__members"."name" = ?',
      'select "id" from "app__members" where "app__members"."name" = ?',
      'update app__members set "name" = ? where "id" = ?',
      'select ? as materialized from "app__members"',
    ]);
    const failed = engine === 'sqlite' ? 2 : 0;
    assertEquals(spans.slice(1).map(({ events }) => events.length), Array(5).fill(failed));
  });
}

Deno.test('PostgreSQL, MySQL and SQL Server: a project sees its statements', async () => {
  const cases = [
    [
      'postgres',
      `select "id" from "app"."members" where "app"."members"."name" = $1 and city = E'Basel'`,
      'select "id" from "app"."members" where "app"."members"."name" = $1 and city = ?',
    ],
    [
      'mysql',
      'select `id` from `app__members` where `app__members`.`name` = ? and city = "Basel"',
      'select `id` from `app__members` where `app__members`.`name` = ? and city = ?',
    ],
    [
      'mssql',
      "select [id] from [app].[members] where [app].[members].[name] = @par0 and city = N'Basel'",
      'select [id] from [app].[members] where [app].[members].[name] = @par0 and city = ?',
    ],
  ] as const;
  for (const [dialect, statement, text] of cases) {
    spans = [];
    const space = { id: 'app', dialect, namespace: 'app', schema: { members } };
    const telemetry = started('development', space)!;
    const name = telemetry.operation!('app', 'SELECT', 'app__members')!;
    const scope = { rlsActive: false, txDepth: 0, statement, dialect };
    await telemetry.observe(name, scope, () => Promise.resolve());
    await assertRejects(() =>
      telemetry.observe(name, scope, () => Promise.reject(new Error(statement)))
    );
    assertEquals(spans.map((span) => span.text), [text, text]);
    assertEquals(spans[1].events, [
      ['error.type', 'unknown'],
      { name: 'unknown', message: 'unknown' },
    ]);
  }
});

for (const engine of ['sqlite', 'turso'] as const) {
  Deno.test(`${engine}: a query with a name of its own runs and has the span of its table`, async () => {
    await using db = await engines[engine]('production');
    await db.spaces.app.execute((d) => d.run(sql`create table app__members (id, name)`));
    spans = [];
    const named = { operationName: 'members.read' };
    assertEquals(await db.spaces.app.execute((d) => d.select().from(members), named), []);
    assertEquals(spans.map(({ name }) => name), ['SELECT app__members']);
  });
}

const app = { id: 'app', dialect: 'sqlite', namespace: 'app', schema: { members } } as const;
const read = { rlsActive: false, txDepth: 0, statement: 'select 4711', dialect: 'sqlite' } as const;

Deno.test('a span in production has these attributes, and equal queries share them', async () => {
  spans = [];
  const telemetry = started('production', app)!;
  const name = telemetry.operation!('app', 'SELECT', 'app__members')!;
  await telemetry.observe(name, read, () => Promise.resolve());
  await telemetry.observe(name, read, () => Promise.resolve());
  await telemetry.observe(name, { ...read, txDepth: 1 }, () => Promise.resolve());
  const attributes = {
    'db.system.name': 'sqlite',
    'netscript.db.target': 'main',
    'netscript.db.space': 'app',
    'db.operation.name': 'SELECT',
    'db.namespace': 'main.app',
    'db.collection.name': 'app__members',
    'db.query.summary': 'SELECT app__members',
    'netscript.db.rls_active': false,
    'netscript.db.tx_depth': 0,
  };
  assertEquals(spans[0].attributes, attributes);
  assertStrictEquals(spans[1].attributes, spans[0].attributes);
  assertEquals(spans[2].attributes, { ...attributes, 'netscript.db.tx_depth': 1 });
});

/** An exporter brings a context that follows the asynchronous work. */
function followContext() {
  const store = new AsyncLocalStorage<Context>();
  context.setGlobalContextManager({
    active: () => store.getStore() ?? ROOT_CONTEXT,
    with: (value, work, self, ...rest) => store.run(value, () => work.apply(self, rest)),
    bind: (_, target) => target,
    enable: () => context as never,
    disable: () => context as never,
  });
}

for (const engine of ['sqlite', 'turso'] as const) {
  Deno.test(`${engine}: a failed query has the code that the caller gets`, async () => {
    await using db = await engines[engine]('production');
    const run = (statement: string) => db.spaces.app.execute((d) => d.run(sql.raw(statement)));
    await run('pragma foreign_keys = on');
    await run(`create table app__members (id integer primary key, name text not null unique,
      age integer check (age > 0), lead integer references app__members(id))`);
    await run("insert into app__members values (1, 'mk7f3a', 1, null)");
    spans = [];
    const failures = [
      ["2, 'mk7f3a', 1, null", 'db.constraint.unique'],
      ["3, 'mk7f3a3', 1, 77", 'db.constraint.foreign_key'],
      ["4, 'mk7f3a4', 0, null", 'db.constraint.check'],
      ['5, null, 1, null', 'db.constraint.check'],
    ];
    for (const [row, code] of failures) {
      const error = await assertRejects(() => run(`insert into app__members values (${row})`));
      assertEquals((error as { code?: string }).code, code);
      assertEquals(spans.at(-1)!.events, [['error.type', code], { name: code, message: code }]);
    }
    const missing = await assertRejects(() => run('select * from app__does_not_exist'));
    assertEquals((missing as { code?: string }).code, 'db.query.failed');
    assertEquals(spans.at(-1)!.events, [
      ['error.type', 'db.query.failed'],
      { name: 'db.query.failed', message: 'db.query.failed' },
    ]);
    assertFalse(JSON.stringify(spans).includes('mk7f3a'));
  });
}

Deno.test('a query that the project records with instrument() is recorded once', async () => {
  followContext();
  try {
    await recordOnce();
  } finally {
    context.disable();
  }
});

async function recordOnce() {
  await using db = await engines.sqlite('production');
  await db.spaces.app.execute((d) => d.run(sql`create table app__members (id, name)`));
  const durations: unknown[] = [];
  const histogram = (name: string) => ({
    record: (_: number, labels: unknown) => {
      if (name === 'db.client.operation.duration') durations.push(labels);
    },
  });
  const gauge = () => ({ addCallback() {}, removeCallback() {} });
  const own = (target: string) =>
    instrument({
      target,
      database: 'app',
      operations: [{
        name: 'members.read',
        space: 'app',
        namespace: 'app',
        collection: 'members',
        operation: 'SELECT',
      }],
      meter: {
        getMeter: () => ({
          createCounter: () => ({ add() {} }),
          createHistogram: histogram,
          createObservableGauge: gauge,
        }),
        forceFlush() {},
      },
      tracer: getTracer('own'),
    });
  const query = () => db.spaces.app.execute((d) => d.select().from(members));
  const names = async (work: () => Promise<unknown>) => {
    spans = [];
    await work();
    return spans.map(({ name }) => name);
  };

  const main = own('main');
  assertEquals(await names(() => main.observe('members.read', read, query)), ['SELECT members']);
  assertEquals(db.snapshotMetrics().queries, 1);
  assertEquals(durations.length, 1);
  // The binding of another connection does not record this query.
  assertEquals(await names(() => main.connection().run('members.read', read, query)), [
    'SELECT app__members',
  ]);
  const both = () => own('other').observe('members.read', read, query);
  assertEquals(await names(() => main.observe('members.read', read, both)), [
    'SELECT members',
    'SELECT members',
  ]);
  assertEquals(db.snapshotMetrics().queries, 2);
  // A lazy query runs when it is awaited.
  const lazy: PromiseLike<unknown> = {
    then: (done, failed) => query().then(done, failed),
  };
  assertEquals(await names(() => main.observe('members.read', read, () => lazy)), [
    'SELECT members',
  ]);

  assertEquals(await names(query), ['SELECT app__members']);
  assertEquals(await names(() => own('other').observe('members.read', read, query)), [
    'SELECT members',
    'SELECT app__members',
  ]);
}

Deno.test('a process that exports its spans sends each query once', async () => {
  const bodies: string[] = [];
  const collector = Deno.serve(
    { port: 0, hostname: '127.0.0.1', onListen() {} },
    async (request) => {
      if (request.url.endsWith('/v1/traces')) bodies.push(await request.text());
      else await request.body?.cancel();
      return Response.json({});
    },
  );
  try {
    const { success, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-all',
        fromFileUrl(new URL('./fixtures/exported-spans.ts', import.meta.url)),
      ],
      env: {
        NODE_ENV: 'production',
        OTEL_DENO: 'true',
        OTEL_TRACES_SAMPLER: 'always_on',
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collector.addr.port}`,
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      },
    }).output();
    assert(success, new TextDecoder().decode(stderr));
  } finally {
    await collector.shutdown();
  }
  const names = bodies
    .flatMap((body) => JSON.parse(body).resourceSpans)
    .flatMap(({ scopeSpans }) => scopeSpans)
    .flatMap(({ spans }) => spans.map(({ name }: { name: string }) => name));
  // The batches arrive in any order.
  assertEquals(names.sort(), ['OTHER app', 'SELECT app__members', 'SELECT own', 'SELECT own']);
  assertFalse(bodies.join().includes('db.query.text'));
});
