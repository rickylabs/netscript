import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { nsAuthSpaceEmission } from '../../../plugins/auth/database/postgres/emission.ts';
import { nsSagasSpaceEmission } from '../../../plugins/sagas/database/postgres/emission.ts';
import { nsWorkersSpaceEmission } from '../../../plugins/workers/database/postgres/emission.ts';
import { nsTriggersSpaceEmission } from '../../../plugins/triggers/database/postgres/emission.ts';
import {
  buildMatchesCatalogCallback,
  loadWorkspaceSpaces,
  parseExpectedCatalogFromDdl,
} from '../src/kernel/adapters/database/drizzle/catalog-matcher.ts';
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
    assertEquals(
      spec.migrations.length,
      emission.migrations.length,
      `migration count mismatch for ${emission.id}`,
    );
    assertEquals(spec.initSql, emission.migrations[0].sql, `initSql mismatch for ${emission.id}`);
    for (let i = 0; i < emission.migrations.length; i++) {
      const liveMig = emission.migrations[i];
      const catMig = spec.migrations[i];
      assertEquals(catMig.id, liveMig.id, `migration id mismatch for ${emission.id}[${i}]`);
      assertEquals(catMig.sql, liveMig.sql, `migration sql mismatch for ${emission.id}[${i}]`);
      assertEquals(
        await migrationDigest(catMig.sql),
        await migrationDigest(liveMig.sql),
        `migrationDigest mismatch for ${emission.id}[${i}]`,
      );
    }

    const fullDdl = spec.migrations.map((m) => m.sql).join('\n');
    const parsedTables = [...parseExpectedCatalogFromDdl(fullDdl).keys()].sort();
    assertEquals(
      parsedTables,
      [...spec.tables].sort(),
      `table inventory mismatch for ${emission.id}`,
    );
    totalTables += spec.tables.length;
  }

  assertEquals(totalTables, 21);
});

Deno.test('loadWorkspaceSpaces includes all ns_triggers migrations and owner_token in expected catalog', async () => {
  const tmpDir = await Deno.makeTempDir({ prefix: 'ns-triggers-catalog-' });
  try {
    const spaces = await loadWorkspaceSpaces(tmpDir, {
      includePluginSpaces: ['ns_triggers'],
    });
    assertEquals(spaces.length, 1);
    const loaded = spaces[0];
    assertEquals(loaded.space.id, 'ns_triggers');
    assertEquals(
      loaded.space.migrations.map((m) => m.id),
      ['0001_init', '0002_idempotency_owner_token'],
    );
    const idempotencyCols = loaded.expectedCatalog?.get('trigger_idempotency');
    assertEquals(idempotencyCols?.get('owner_token'), {
      typeNorm: 'character varying(64)',
      notNull: false,
    });

    // Live catalog matcher must match when owner_token is present and reject when missing.
    const expectedMap = new Map([[loaded.space.id, loaded.expectedCatalog!]]);
    const matcher = buildMatchesCatalogCallback(expectedMap);
    const rows: Record<string, unknown>[] = [];
    for (const [tableName, cols] of loaded.expectedCatalog!.entries()) {
      for (const [colName, colSpec] of cols.entries()) {
        rows.push({
          rel: tableName,
          col: colName,
          typ: colSpec.typeNorm,
          not_null: colSpec.notNull,
        });
      }
    }
    assertEquals(matcher('ns_triggers', rows), true);
    const withoutOwnerToken = rows.filter(
      (r) => !(r.rel === 'trigger_idempotency' && r.col === 'owner_token'),
    );
    assertEquals(matcher('ns_triggers', withoutOwnerToken), false);
  } finally {
    await Deno.remove(tmpDir, { recursive: true });
  }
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
