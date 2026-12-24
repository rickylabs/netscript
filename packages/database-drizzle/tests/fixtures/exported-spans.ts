/** Queries of a process in production that exports its spans with Deno. */
import { sql } from 'drizzle-orm';
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import { defineDatabase, defineDbSpace, sqlite } from '@netscript/database-drizzle-sqlite';
import { createOtelDenoMeter } from '@netscript/telemetry/otel';
import { getTracer } from '@netscript/telemetry/tracer';
import { databaseTelemetry, instrument } from '../../src/telemetry/mod.ts';

const members = sqliteTable('app__members', { id: integer('id').primaryKey() });
const app = defineDbSpace('app', { schema: { members }, migrations: [], dependsOn: [] });
const telemetry = databaseTelemetry({ target: 'main', spaces: [app] });
await using db = await defineDatabase({
  targets: { main: sqlite({ connection: ':memory:', telemetry }) },
  spaces: { main: [app] },
}).connect();
const own = (target: string) =>
  instrument({
    target,
    database: 'app',
    operations: [{
      name: 'members.read',
      space: 'app',
      namespace: 'app',
      collection: 'own',
      operation: 'SELECT',
    }],
    meter: createOtelDenoMeter(),
    tracer: getTracer('own'),
  });
const read = () => db.spaces.app.execute((d) => d.select().from(members));

await db.spaces.app.execute((d) => d.run(sql`create table app__members (id integer primary key)`));
await read();
const scope = { rlsActive: false, txDepth: 0 };
const inner = () => own('other').observe('members.read', scope, read);
await own('main').observe('members.read', scope, inner);
