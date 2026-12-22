import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { nsAuthSpaceEmission } from '../../../plugins/auth/database/postgres/emission.ts';
import { nsSagasSpaceEmission } from '../../../plugins/sagas/database/postgres/emission.ts';
import { nsWorkersSpaceEmission } from '../../../plugins/workers/database/postgres/emission.ts';
import { nsTriggersSpaceEmission } from '../../../plugins/triggers/database/postgres/emission.ts';
import { parseExpectedCatalogFromDdl } from '../src/kernel/adapters/database/drizzle/catalog-matcher.ts';
import { PLUGIN_ADOPT_CATALOG } from '../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import { executePluginSpaceEmit } from '../src/kernel/adapters/database/drizzle/plugin-emit-adapter.ts';

const REPO_ROOT = new URL('../../../', import.meta.url).pathname;

const LIVE_EMISSIONS = [
  { pluginDir: 'plugins/auth', emission: nsAuthSpaceEmission },
  { pluginDir: 'plugins/sagas', emission: nsSagasSpaceEmission },
  { pluginDir: 'plugins/workers', emission: nsWorkersSpaceEmission },
  { pluginDir: 'plugins/triggers', emission: nsTriggersSpaceEmission },
] as const;

Deno.test('PLUGIN_ADOPT_CATALOG matches all 4 live plugin emissions byte-for-byte (21 tables)', async () => {
  assertEquals(PLUGIN_ADOPT_CATALOG.length, 4);
  let totalTables = 0;

  for (const { emission } of LIVE_EMISSIONS) {
    const spec = PLUGIN_ADOPT_CATALOG.find((entry) => entry.spaceId === emission.id);
    if (!spec) {
      throw new Error(`Missing catalog entry for ${emission.id}`);
    }
    assertEquals(emission.migrations.length, 1);
    const liveSql = emission.migrations[0].sql;
    assertEquals(spec.initSql, liveSql, `initSql mismatch for ${emission.id}`);
    assertEquals(
      await migrationDigest(spec.initSql),
      await migrationDigest(liveSql),
      `migrationDigest mismatch for ${emission.id}`,
    );

    const parsedTables = [...parseExpectedCatalogFromDdl(spec.initSql).keys()].sort();
    assertEquals(
      parsedTables,
      [...spec.tables].sort(),
      `table inventory mismatch for ${emission.id}`,
    );
    totalTables += spec.tables.length;
  }

  assertEquals(totalTables, 21);
});

Deno.test('plugin db emit --verify passes cleanly across all 4 first-party plugins', async () => {
  for (const { pluginDir, emission } of LIVE_EMISSIONS) {
    const outcome = await executePluginSpaceEmit({
      pluginRoot: join(REPO_ROOT, pluginDir),
      dialect: 'postgres',
      verify: true,
    });
    assertEquals(outcome.ok, true, `Expected clean verification for ${pluginDir}`);
    assertEquals(outcome.exitCode, 0);
    assertEquals(outcome.spaceId, emission.id);
    assertEquals(outcome.driftedFiles, []);
  }
});
