/**
 * @module infra/database/scaffolder_test
 */

import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { describe, it } from 'jsr:@std/testing@^1/bdd';

import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import { Scaffolder } from '../../adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../adapters/scaffold/template-adapter.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../application/registries/template-registry.ts';
import { DatabaseScaffolder } from './scaffolder.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();

describe('DatabaseScaffolder', () => {
  it('renders Drizzle workspace spaces, kit snapshots, registry, and scripts', async () => {
    const fs = new MemoryFileSystemAdapter();
    const templateAdapter = new StringTemplateAdapter(fs);
    const scaffolder = new Scaffolder(templateAdapter, fs);
    const databaseScaffolder = new DatabaseScaffolder(
      scaffolder,
      fs,
      templateAdapter,
    );

    await databaseScaffolder.scaffold({
      projectName: 'alpha-app',
      targetPath: '/project',
      engine: 'mysql',
      modelName: 'Product',
      importMode: 'jsr',
    });

    const schema = await fs.readFile('/project/database/mysql/spaces/app/schema.ts');
    const dto = await fs.readFile('/project/database/mysql/spaces/app/dto.ts');
    const space = await fs.readFile('/project/database/mysql/spaces/app/space.ts');
    const migrationsGen = await fs.readFile(
      '/project/database/mysql/spaces/app/migrations.generated.ts',
    );
    const initSql = await fs.readFile(
      '/project/database/mysql/spaces/app/migrations/0001_init/migration.sql',
    );
    const initKitSnap = await fs.readFile(
      '/project/database/mysql/spaces/app/migrations/0001_init/snapshot.json',
    );
    const canonicalSnap = await fs.readFile('/project/database/mysql/spaces/app/snapshot.json');
    const spacesRegistry = await fs.readFile(
      '/project/database/mysql/spaces/registry.generated.ts',
    );
    const migrate = await fs.readFile('/project/database/mysql/scripts/migrate.ts');
    const seed = await fs.readFile('/project/database/mysql/scripts/seed.ts');

    assertStringIncludes(schema, 'mysqlTable("app__products"');
    assertStringIncludes(dto, 'export const ProductSchema = z.strictObject({');
    assertStringIncludes(dto, 'export const ProductCreateInput = z.object({');
    assertStringIncludes(dto, 'export const ProductUpdateInput = ProductCreateInput.partial();');
    assertEquals(dto.includes('drizzle-orm'), false);
    assertStringIncludes(space, "defineDbSpace('app'");
    assertStringIncludes(migrationsGen, '0001_init');
    assertStringIncludes(initSql, 'CREATE TABLE');
    assertEquals(JSON.parse(initKitSnap).dialect, 'mysql');
    assertEquals(JSON.parse(canonicalSnap).dialect, 'mysql');
    assertStringIncludes(spacesRegistry, 'registeredSpaces');
    assertStringIncludes(migrate, 'createMysqlMigrationPort');
    assertStringIncludes(migrate, 'registeredSpaces');
    assertStringIncludes(seed, 'd.insert(appSchema.products).values(');
    assertStringIncludes(seed, 'Seed Product');
    assertEquals(await fs.exists('/project/database/mysql/schema/schema.prisma'), false);
  });

  it('derives unique container database names for added engines', async () => {
    const fs = new MemoryFileSystemAdapter();
    const templateAdapter = new StringTemplateAdapter(fs);
    const scaffolder = new Scaffolder(templateAdapter, fs);
    const databaseScaffolder = new DatabaseScaffolder(
      scaffolder,
      fs,
      templateAdapter,
    );

    const mysql = await databaseScaffolder.scaffold({
      projectName: 'alpha-app',
      targetPath: '/project',
      engine: 'mysql',
      configKey: 'mysql',
      importMode: 'jsr',
    });
    const defaultSeed = await fs.readFile('/project/database/mysql/scripts/seed.ts');
    const mssql = await databaseScaffolder.scaffold({
      projectName: 'alpha-app',
      targetPath: '/project',
      engine: 'mssql',
      configKey: 'mssql',
      importMode: 'jsr',
      overwrite: true,
    });

    assertStringIncludes(mysql.databaseName, 'alpha-app-mysql-db');
    assertStringIncludes(mssql.databaseName, 'alpha-app-mssql-db');
    assert(defaultSeed.includes('d.insert(appSchema.exampleRecords).values('));
  });
});
