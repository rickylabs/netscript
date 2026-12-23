import { assert, assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';

import { MemoryFileSystemAdapter } from '../scaffold/memory-fs.ts';
import { Scaffolder } from '../scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../scaffold/template-adapter.ts';
import {
  copyPluginSchemasToRootDb,
  copyPluginSchemaToRootDb,
  detectPluginDbRequirement,
} from './db-integration.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';

function sampleSpaceFragments(spaceId: string, dialect = 'postgres') {
  return [
    {
      path: `database/${dialect}/schema.ts`,
      content: `import { pgSchema, text } from 'drizzle-orm/pg-core';
const s = pgSchema(${JSON.stringify(spaceId)});
export const items = s.table('items', { id: text('id').primaryKey() });
`,
    },
    {
      path: `database/${dialect}/dto.ts`,
      content: `import { z } from 'zod';
export const ItemSchema = z.object({ id: z.string() });
`,
    },
    {
      path: `database/${dialect}/migrations.generated.ts`,
      content: `export const migrations = [
  {
    id: '0001_init',
    sql: 'CREATE SCHEMA IF NOT EXISTS "${spaceId}";\\nCREATE TABLE "${spaceId}"."items" ("id" text PRIMARY KEY NOT NULL);',
    digest: 'abc123',
  },
] as const;
`,
    },
    {
      path: `database/${dialect}/space.generated.ts`,
      content: `import { defineDbSpace } from '@netscript/database-drizzle-postgres';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';
export const space = defineDbSpace(${JSON.stringify(spaceId)}, {
  schema,
  migrations,
  rls: { enabled: false },
});
`,
    },
  ];
}

Deno.test('copyPluginSchemaToRootDb installs plugin Drizzle space files, snapshot, owner, and regenerates registry', async () => {
  const fs = new MemoryFileSystemAdapter();
  const scaffolder = new Scaffolder(new StringTemplateAdapter(fs), fs);
  for (const frag of sampleSpaceFragments('ns_test_worker')) {
    await fs.writeFile(`/project/plugins/test-worker/${frag.path}`, frag.content);
  }

  const result = await copyPluginSchemaToRootDb(
    '/project',
    'test-worker',
    {
      requiresDb: true,
      dbExists: true,
      targetConfigKey: 'main',
      targetEngine: 'postgres',
      needsProvisioning: false,
    },
    { fs, scaffolder },
  );

  if (result === null) throw new Error('Expected Drizzle space install result.');
  assertEquals(result.spaceId, 'ns_test_worker');
  assertEquals(result.engine, 'postgres');
  assertEquals(
    await fs.exists('/project/database/postgres/spaces/ns_test_worker/space.generated.ts'),
    true,
  );
  assertEquals(
    await fs.exists('/project/database/postgres/spaces/ns_test_worker/snapshot.json'),
    true,
  );
  const owner = JSON.parse(
    await fs.readFile('/project/database/postgres/spaces/ns_test_worker/.owner.json'),
  );
  assertEquals(owner.pluginName, 'test-worker');
  const registry = await fs.readFile('/project/database/postgres/spaces/registry.generated.ts');
  assertStringIncludes(registry, './ns_test_worker/space.generated.ts');
  assertStringIncludes(registry, 'registeredSpaces');
});

Deno.test('copyPluginSchemaToRootDb skips non-DB plugins', async () => {
  const fs = new MemoryFileSystemAdapter();
  const scaffolder = new Scaffolder(new StringTemplateAdapter(fs), fs);
  for (const frag of sampleSpaceFragments('ns_no_db')) {
    await fs.writeFile(`/project/plugins/no-db/${frag.path}`, frag.content);
  }

  const result = await copyPluginSchemaToRootDb(
    '/project',
    'no-db',
    {
      requiresDb: false,
      dbExists: false,
      targetConfigKey: null,
      targetEngine: null,
      needsProvisioning: false,
    },
    { fs, scaffolder },
  );

  assertEquals(result, null);
  assertEquals(
    await fs.exists('/project/database/postgres/spaces/ns_no_db/space.generated.ts'),
    false,
  );
});

Deno.test('copyPluginSchemasToRootDb prefers package fragments over local placeholders and maps turso to sqlite', async () => {
  const fs = new MemoryFileSystemAdapter();
  const scaffolder = new Scaffolder(new StringTemplateAdapter(fs), fs);
  const sqliteFragments = sampleSpaceFragments('ns_sagas', 'sqlite');

  const results = await copyPluginSchemasToRootDb(
    '/project',
    'sagas',
    {
      requiresDb: true,
      dbExists: true,
      targetConfigKey: 'main',
      targetEngine: 'turso',
      needsProvisioning: false,
    },
    { fs, scaffolder },
    {
      packageFragments: sqliteFragments,
      schemaDeclared: true,
    },
  );

  assertEquals(results.length, 4);
  assert(results.every((r) => r.spaceId === 'ns_sagas' && r.engine === 'turso'));
  assertEquals(
    await fs.exists('/project/database/turso/spaces/ns_sagas/space.generated.ts'),
    true,
  );
  const registry = await fs.readFile('/project/database/turso/spaces/registry.generated.ts');
  assertStringIncludes(registry, './ns_sagas/space.generated.ts');
});

Deno.test('copyPluginSchemasToRootDb fails closed when declared space is missing, without widening no-DB behavior', async () => {
  const fs = new MemoryFileSystemAdapter();
  const scaffolder = new Scaffolder(new StringTemplateAdapter(fs), fs);
  const packageSearchPath = 'jsr:@example/plugin@0.0.2/database/postgres/space.generated.ts';
  const detection = {
    requiresDb: true,
    dbExists: true,
    targetConfigKey: 'main',
    targetEngine: 'postgres' as const,
    needsProvisioning: false,
  };

  const error = await assertRejects(
    () =>
      copyPluginSchemasToRootDb(
        '/project',
        'missing-db-plugin',
        detection,
        { fs, scaffolder },
        { schemaDeclared: true, packageSearchPath },
      ),
    ScaffoldValidationError,
  );
  assertStringIncludes(error.message, 'missing-db-plugin');
  assertEquals(error.context?.searchedPaths, [
    '/project/plugins/missing-db-plugin/database/postgres',
    '/project/plugins/missing-db-plugin/database',
    packageSearchPath,
  ]);
  assertEquals(
    await copyPluginSchemasToRootDb(
      '/project',
      'no-schema',
      detection,
      { fs, scaffolder },
      { schemaDeclared: false },
    ),
    [],
  );
  assertEquals(
    await copyPluginSchemasToRootDb(
      '/project',
      'no-db',
      { ...detection, requiresDb: false, targetEngine: null },
      { fs, scaffolder },
      { schemaDeclared: true },
    ),
    [],
  );
});

Deno.test('copyPluginSchemasToRootDb rejects spaceId collision with another plugin, and allows same-plugin reinstall', async () => {
  const fs = new MemoryFileSystemAdapter();
  const scaffolder = new Scaffolder(new StringTemplateAdapter(fs), fs);
  const detection = {
    requiresDb: true,
    dbExists: true,
    targetConfigKey: 'main',
    targetEngine: 'postgres' as const,
    needsProvisioning: false,
  };
  const frags = sampleSpaceFragments('ns_shared');

  await copyPluginSchemasToRootDb('/project', 'plugin-a', detection, { fs, scaffolder }, {
    packageFragments: frags,
    schemaDeclared: true,
  });

  // Different plugin targeting same spaceId fails closed
  await assertRejects(
    () =>
      copyPluginSchemasToRootDb('/project', 'plugin-b', detection, { fs, scaffolder }, {
        packageFragments: frags,
        schemaDeclared: true,
      }),
    ScaffoldValidationError,
    'owned by plugin "plugin-a"',
  );

  // Same plugin reinstalling with overwrite succeeds
  const updated = frags.map((f) =>
    f.path.endsWith('dto.ts') ? { ...f, content: `${f.content}// updated\n` } : f
  );
  const rerun = await copyPluginSchemasToRootDb('/project', 'plugin-a', detection, {
    fs,
    scaffolder,
  }, {
    packageFragments: updated,
    schemaDeclared: true,
    overwrite: true,
  });
  assertEquals(rerun.length, 4);
  assertStringIncludes(
    await fs.readFile('/project/database/postgres/spaces/ns_shared/dto.ts'),
    '// updated',
  );
});

Deno.test('detectPluginDbRequirement fails closed when --db <engine> is ambiguous across multiple databases', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/project/appsettings.json',
    JSON.stringify({
      NetScript: {
        PrimaryDatabase: 'main',
        Databases: {
          main: { Enabled: true, Engine: 'Postgres', DatabaseName: 'demo-db' },
          analytics: { Enabled: true, Engine: 'Postgres', DatabaseName: 'demo-analytics-db' },
        },
      },
    }),
  );

  const error = await assertRejects(
    () =>
      detectPluginDbRequirement(
        '/project',
        { defaultRequiresDb: true } as never,
        { db: 'postgres' },
        fs,
      ),
    ScaffoldValidationError,
    'Multiple "postgres" databases are configured (main, analytics)',
  );
  assertEquals(error.context?.matchingDatabases, ['main', 'analytics']);
});
