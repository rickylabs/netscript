/** Apply one migration to `app` in a process of its own: `run-migration.ts <url> <sql>`. */
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { defineDbSpace } from '../../mod.ts';
import { createPostgresMigrationPort } from '../../src/migrations/mod.ts';

const [connection, sql] = Deno.args;
const migrations = [{ id: '0001', sql, digest: await migrationDigest(sql) }];
const spaces = [defineDbSpace('app', { schema: {}, migrations })];
await using port = createPostgresMigrationPort({ target: 'main', connection, spaces });
await port.applyLatest('main');
