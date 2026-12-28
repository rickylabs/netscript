/** A generated project hands `databaseTelemetry` to each of its databases. */
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { DatabaseWorkspaceMutator } from '../src/kernel/adapters/database/workspace-mutator.ts';
import { MemoryFileSystemAdapter } from '../src/kernel/adapters/scaffold/memory-fs.ts';
import {
  generateDrizzleDatabaseDenoJson,
  generateDrizzleEngineMod,
  generateMultiEngineDatabaseRegistry,
} from '../src/kernel/templates/drizzle/generate-drizzle-workspace.ts';

const ENGINES = ['postgres', 'mysql', 'mssql', 'sqlite', 'turso'] as const;

Deno.test('each engine module has the telemetry with its switches and can import it', () => {
  for (const engine of ENGINES) {
    const source = generateDrizzleEngineMod('main', 'app', engine);
    for (
      const part of [
        "} from '@netscript/database-drizzle/telemetry';",
        'export function databaseTelemetry(options: DatabaseTelemetryOptions) {',
        'return recordSpans({ enabled: true, queryText: true, ...options });',
      ]
    ) assertStringIncludes(source, part, engine);
    for (const importMode of ['jsr', 'local'] as const) {
      const { imports } = JSON.parse(
        generateDrizzleDatabaseDenoJson({
          projectName: 'demo',
          configKey: 'main',
          engine,
          importMode,
          localBase: '../..',
        }),
      );
      assert(imports['@netscript/database-drizzle/telemetry'], `${engine} ${importMode}`);
    }
  }
});

Deno.test('the registry hands the telemetry to one target, several targets and several engines', () => {
  for (const engine of ENGINES) {
    const key = engine === 'turso' ? 'targetKey' : '"main"';
    const line = `telemetry: databaseTelemetry({ target: ${key}, spaces: registeredSpaces }),`;
    const one = generateMultiEngineDatabaseRegistry([{ configKey: 'main', engine }], 'main');
    assertEquals(one.split(line).length - 1, 1, engine);
    assertStringIncludes(one, '  databaseTelemetry,\n');
  }
  const two = generateMultiEngineDatabaseRegistry([
    { configKey: 'main', engine: 'mysql' },
    { configKey: 'reports', engine: 'mysql' },
  ], 'main');
  for (const key of ['main', 'reports']) {
    assertStringIncludes(
      two,
      `telemetry: databaseTelemetry({ target: "${key}", spaces: registeredSpaces }),`,
    );
  }
  const mixed = generateMultiEngineDatabaseRegistry([
    { configKey: 'main', engine: 'postgres' },
    { configKey: 'edge', engine: 'turso' },
  ], 'main');
  for (
    const part of [
      'databaseTelemetry as postgresTelemetry,',
      'telemetry: postgresTelemetry({ target: "main", spaces: postgresSpaces }),',
      'databaseTelemetry as tursoTelemetry,',
      'telemetry: tursoTelemetry({ target: targetKey, spaces: tursoSpaces }),',
    ]
  ) assertStringIncludes(mixed, part);
});

/** Regenerate the registry of a project with these engine modules. */
async function registryOf(postgres: string, sqlite: string): Promise<string> {
  const fs = new MemoryFileSystemAdapter();
  const scaffolder = {
    writeFile: async (path: string, content: string) => {
      await fs.writeFile(path, content);
      return true;
    },
  };
  const mutator = new DatabaseWorkspaceMutator(
    fs,
    scaffolder as never,
    {} as never,
    {} as never,
  );
  await fs.writeFile(
    '/project/appsettings.json',
    JSON.stringify({
      NetScript: {
        PrimaryDatabase: 'main',
        Databases: { main: { Engine: 'Postgres' }, edge: { Engine: 'Sqlite' } },
      },
    }),
  );
  await fs.writeFile('/project/database/postgres/mod.ts', postgres);
  await fs.writeFile('/project/database/sqlite/mod.ts', sqlite);
  await mutator.regenerateDatabaseFacade('/project');
  assertEquals(await fs.readFile('/project/database/postgres/mod.ts'), postgres);
  assertEquals(await fs.readFile('/project/database/sqlite/mod.ts'), sqlite);
  return await fs.readFile('/project/database/registry.ts');
}

Deno.test('a project keeps working when its engine module has no telemetry to export', async () => {
  const sqlite = generateDrizzleEngineMod('edge', 'app', 'sqlite');
  for (
    const postgres of [
      'export { postgres };\n',
      '// databaseTelemetry is not here.\nexport { postgres };\n',
      "import { databaseTelemetry } from './own.ts';\nexport { postgres };\n",
      '// export function databaseTelemetry() {}\nexport { postgres };\n',
      '/* export const databaseTelemetry = 1; */\nexport { postgres };\n',
      'export { postgres /* databaseTelemetry */ };\n',
      "export { databaseTelemetry as other, postgres } from './own.ts';\n",
    ]
  ) {
    const registry = await registryOf(postgres, sqlite);
    assertFalse(registry.includes('postgresTelemetry'), postgres);
    assertStringIncludes(registry, 'telemetry: sqliteTelemetry({ target: "edge"');
  }
});

Deno.test('a changed engine module keeps its telemetry when the project adds a database', async () => {
  const off = (source: string) => source.replace('enabled: true', 'enabled: false');
  const postgres = off(generateDrizzleEngineMod('main', 'app', 'postgres'));
  assertStringIncludes(
    postgres,
    'return recordSpans({ enabled: false, queryText: true, ...options });',
  );
  for (
    const sqlite of [
      off(generateDrizzleEngineMod('edge', 'app', 'sqlite')),
      "export { databaseTelemetry, sqlite } from './own.ts';\n",
      'export const databaseTelemetry = () => undefined;\n',
    ]
  ) {
    const registry = await registryOf(postgres, sqlite);
    assertStringIncludes(registry, 'telemetry: postgresTelemetry({ target: "main"');
    assertStringIncludes(registry, 'telemetry: sqliteTelemetry({ target: "edge"');
  }
});
