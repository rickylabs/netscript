import { DenoGeneratedSourceFormatter } from '../../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { describe, it } from 'jsr:@std/testing@^1/bdd';
import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';

import { MemoryFileSystemAdapter } from '../../../../kernel/adapters/scaffold/memory-fs.ts';
import { Scaffolder } from '../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../kernel/adapters/scaffold/template-adapter.ts';
import { DbEngineRegistry } from '../../../../kernel/application/registries/db-engine-registry.ts';
import { DatabaseScaffolder } from '../../../../kernel/adapters/database/scaffolder.ts';
import { DatabaseWorkspaceMutator } from '../../../../kernel/adapters/database/workspace-mutator.ts';
import { addDb } from './add-db.ts';
import { planDbAdd } from './plan-db-add.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../kernel/application/registries/template-registry.ts';

// This flow renders root project metadata via sync template generators, which
// require a previously-awaited registry hydration. The test drives the flow
// directly (outside the CLI dispatch path), so hydrate at module load.
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

describe('public add database flow', () => {
  it('plans a database add request from project metadata', async () => {
    const fs = new MemoryFileSystemAdapter();
    await writeProjectFiles(fs);

    const plan = await planDbAdd({
      engine: 'POSTGRES',
      configKey: undefined,
      projectRoot: '/workspace/alpha',
      overwrite: false,
    }, {
      fs,
      registry: new DbEngineRegistry(),
    });

    assertEquals(plan.engine, 'postgres');
    assertEquals(plan.configKey, 'main');
    assertEquals(plan.projectName, 'alpha-app');
  });

  it('writes the database workspace and root project metadata', async () => {
    const fs = new MemoryFileSystemAdapter();
    await writeProjectFiles(fs);
    const templateAdapter = new StringTemplateAdapter(fs);
    const scaffolder = new Scaffolder(templateAdapter, fs);
    const registry = new DbEngineRegistry();

    await addDb({
      engine: 'sqlite',
      configKey: 'primary',
      projectRoot: '/workspace/alpha',
      overwrite: false,
    }, {
      fs,
      registry,
      databaseScaffolder: new DatabaseScaffolder(scaffolder, fs, templateAdapter, registry),
      workspaceMutator: new DatabaseWorkspaceMutator(
        fs,
        scaffolder,
        templateAdapter,
        new DenoGeneratedSourceFormatter(new DenoProcess()),
      ),
    });

    const appsettings = JSON.parse(
      await fs.readFile('/workspace/alpha/appsettings.json'),
    );
    const denoJson = JSON.parse(await fs.readFile('/workspace/alpha/deno.json'));
    const dbDenoJson = JSON.parse(
      await fs.readFile('/workspace/alpha/database/sqlite/deno.json'),
    );

    assertEquals(appsettings.NetScript.Databases.primary.Engine, 'Sqlite');
    assertEquals(denoJson.workspace.includes('./database/sqlite'), true);
    assertStringIncludes(
      dbDenoJson.imports['@netscript/database'],
      'jsr:@netscript/database',
    );
  });

  it('fails closed when a legacy Prisma workspace has not yet been adopted', async () => {
    const fs = new MemoryFileSystemAdapter();
    await writeProjectFiles(fs);
    await fs.writeFile(
      '/workspace/alpha/database/postgres/schema/schema.prisma',
      'datasource db { provider = "postgresql" }\n',
    );

    await assertRejects(
      () =>
        planDbAdd({
          engine: 'sqlite',
          configKey: 'cache',
          projectRoot: '/workspace/alpha',
          overwrite: false,
        }, {
          fs,
          registry: new DbEngineRegistry(),
        }),
      ScaffoldValidationError,
      'netscript db adopt',
    );
  });
});

async function writeProjectFiles(fs: MemoryFileSystemAdapter): Promise<void> {
  await fs.writeFile(
    '/workspace/alpha/appsettings.json',
    JSON.stringify(
      {
        NetScript: {
          Name: 'alpha-app',
          Databases: {},
        },
      },
      null,
      2,
    ) + '\n',
  );
  await fs.writeFile(
    '/workspace/alpha/deno.json',
    JSON.stringify({ workspace: ['apps/web'] }, null, 2) + '\n',
  );
}
