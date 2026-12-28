import { DenoGeneratedSourceFormatter } from '../runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../runtime/process/deno-process.ts';
import { assertEquals } from '@std/assert';
import { MemoryFileSystemAdapter } from '../scaffold/memory-fs.ts';
import { DatabaseWorkspaceMutator } from './workspace-mutator.ts';

Deno.test('database removal repairs primary and tool references', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/project/appsettings.json',
    JSON.stringify({
      NetScript: {
        PrimaryDatabase: 'primary',
        Databases: {
          primary: { Engine: 'Postgres', DatabaseName: 'main' },
          reports: { Engine: 'Postgres', DatabaseName: 'reports' },
        },
        Tools: { 'prisma-studio': { Database: 'primary' } },
      },
    }),
  );
  const mutator = new DatabaseWorkspaceMutator(
    fs,
    {} as never,
    {} as never,
    new DenoGeneratedSourceFormatter(new DenoProcess()),
  );
  await mutator.removeDatabaseFromAppsettings('/project', 'primary');
  const settings = JSON.parse(await fs.readFile('/project/appsettings.json'));
  assertEquals(settings.NetScript.PrimaryDatabase, 'reports');
  assertEquals(settings.NetScript.Tools['prisma-studio'].Database, 'reports');
  assertEquals(settings.NetScript.Databases.primary, undefined);
});

Deno.test('regenerateDatabaseFacade cleans up stale database/registry.ts and database/mod.ts when last database is removed', async () => {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    '/project/appsettings.json',
    JSON.stringify({ NetScript: { Databases: {} } }),
  );
  await fs.writeFile('/project/database/registry.ts', 'export const stale = true;\n');
  await fs.writeFile('/project/database/mod.ts', 'export * from "./registry.ts";\n');

  const mutator = new DatabaseWorkspaceMutator(
    fs,
    {} as never,
    {} as never,
    new DenoGeneratedSourceFormatter(new DenoProcess()),
  );
  await mutator.regenerateDatabaseFacade('/project');

  assertEquals(await fs.exists('/project/database/registry.ts'), false);
  assertEquals(await fs.exists('/project/database/mod.ts'), false);
});
