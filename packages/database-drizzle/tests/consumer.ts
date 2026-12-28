/** Cross-runtime ESM consumer. Run only through verify-node.ts in an isolated directory. */
import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { trace } from '@opentelemetry/api';
import { integer, PgDialect, pgSchema } from 'drizzle-orm/pg-core';
import { defineDbSpace, orderSpaces, type SpaceMigration } from '@netscript/database-drizzle';
import { cursorPage, wireCodec } from '@netscript/database-drizzle/dto';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { type DbQueryRecord, instrument } from '@netscript/database-drizzle/telemetry';
import {
  createMigrationPort,
  migrationDigest,
  splitPostgresSql,
} from '@netscript/database-drizzle/migrations';
import { emitSpace, normalizePull, runKit } from '@netscript/database-drizzle/control-plane';
import { readPrismaSource } from '@netscript/database-drizzle/prisma-source';

const target = 'app', space = 'orders';
const items = pgSchema(space).table('items', { id: integer().primaryKey() });
const fields = { id: { kind: 'integer' }, at: { kind: 'timestamp' } } as const;
const schema = wireCodec(fields);
const dto = { id: 17, at: '2026-12-20T01:02:03.000Z' };
const row = schema.parse(dto);
assert(row.at instanceof Date);
assert.deepEqual(schema.encode(row), dto);

const options = { columns: [items.id], direction: 'asc', limit: 3 } as const;
const token = cursorPage(options).next([dto.id]);
const next = cursorPage({ ...options, cursor: token });
const predicate = new PgDialect().sqlToQuery(next.where!);
assert.deepEqual(predicate.params, [17]);
assert.throws(() => cursorPage({ ...options, direction: 'desc', cursor: token }));

const sql = 'DO $$ BEGIN PERFORM 1; END $$;\r\nSELECT 2;';
const files = await emitSpace({
  id: space,
  entities: { Order: fields },
  migrations: [{ id: 'first', sql }],
});
const root = fileURLToPath(new URL('.', import.meta.url));
assert(basename(root).startsWith('w2-consumer-'), 'Run through verify-node.ts');
for (const [name, text] of Object.entries(files)) {
  await writeFile(join(root, name), text, { flag: 'wx' });
}
await writeFile(join(root, 'schema.prisma'), 'model Item {\n  id Int @id\n}\n', { flag: 'wx' });
const prisma = await readPrismaSource(root, '.');
assert.deepEqual([prisma.files.map(({ file }) => file), prisma.problems], [['schema.prisma'], []]);
const load = async (name: string) => await import(new URL(name, import.meta.url).href);
const journal: { migrations: readonly SpaceMigration[] } = await load('migrations.generated.ts');
const client: { OrderSchema: { parse(input: unknown): unknown } } = await load('dto.ts');
assert.deepEqual(client.OrderSchema.parse(dto), dto);
assert.throws(() => client.OrderSchema.parse(row));
const digest = await migrationDigest(sql);
assert.equal(journal.migrations[0].digest, digest);
assert.equal(splitPostgresSql(journal.migrations[0].sql).length, 2);
const descriptor = defineDbSpace(space, { schema: { items }, migrations: journal.migrations });
assert.equal(orderSpaces([descriptor])[0].schema.items, items);
let locked = 0;
const port = createMigrationPort({
  target,
  spaces: [descriptor],
  store: {
    target,
    inspect: () =>
      Promise.resolve({ catalogDigest: 'a'.repeat(64), matchesSchema: true, journal: [] }),
    extension: () => Promise.resolve(undefined),
    withLock() {
      locked++;
      throw new Error('Unexpected lock');
    },
  },
});
const plan = await port.plan(target);
assert.equal(plan.migrations[0].id, 'orders.first');
await assert.rejects(() => port.apply({ ...plan, migrations: [] }), {
  code: 'db.migration.digest_mismatch',
});
assert.equal(locked, 0);

const operation = {
  space,
  target,
  operation: 'DELETE',
  collection: 'items',
  hasWhere: false,
} as const;
const hooks = createDbHooks([{
  name: 'policy',
  query: {
    beforeQuery(ctx) {
      return ctx.hasWhere ? undefined : false;
    },
  },
}]);
assert.throws(() => hooks.query('beforeQuery', operation), { code: 'db.policy.denied' });
const logs: DbQueryRecord[] = [];
let flushes = 0;
const db = instrument({
  target,
  database: 'app',
  operations: [{ ...operation, name: 'items.delete', namespace: space }],
  tracer: trace.getTracer('workspace-smoke'),
  meter: {
    getMeter: () => ({
      createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
      createCounter: () => ({ add() {} }),
      createHistogram: () => ({ record() {} }),
    }),
    forceFlush() {
      flushes++;
    },
  },
  log(record) {
    logs.push(record);
  },
});
const conn = db.connection();
const secret = 'untrusted_sentinel';
const info = { sql: secret, host: secret, database: secret, prepared: false, paramCount: 0 };
const fault = Object.assign(new Error(secret), { code: '40001' });
await conn.run('items.delete', { rlsActive: true, txDepth: 1 }, () => {
  const start = conn.plugin.onQueryStart!(info);
  conn.plugin.onQueryError!(start, info, fault, {
    unit: 'us',
    total: 2000,
    queueWait: 100,
    write: 80,
    ttfb: 900,
    download: 100,
    decode: 2,
    bytesSent: 1,
    bytesReceived: 1,
    rowCount: 0,
    columnCount: 0,
    command: secret,
    prepared: false,
    error: fault,
  });
  return Promise.resolve();
});
const metrics = db.snapshotMetrics();
assert.deepEqual(metrics, { queries: 1, failures: 1, inFlight: 0, durationMs: 2 });
assert.equal(logs[0].errorType, 'db.tx.serialization_failure');
assert(!JSON.stringify({ logs, metrics }).includes(secret));
await Promise.all([db.shutdown(), db.shutdown()]);
assert.equal(flushes, 1);

const pulled = normalizePull({
  'schema.ts': 'export const x=1;',
  'relations.ts': "export * from './schema';",
});
assert.equal(pulled['relations.ts'], "export * from './schema.ts';");
const kit = await runKit({
  operation: 'exportSql',
  space,
  schema:
    'import { pgSchema, integer } from "drizzle-orm/pg-core"; export const items=pgSchema("orders").table("items",{id:integer().primaryKey()});',
});
assert(kit.status === 'ok');
assert.match(kit.statements.join(''), /CREATE TABLE "orders"."items"/);
stdout.write(
  JSON.stringify({
    entries: 7,
    token,
    digest,
    plan: plan.digest,
    metrics,
    flushes,
    logs,
    kit: kit.status,
    locked,
  }),
);
