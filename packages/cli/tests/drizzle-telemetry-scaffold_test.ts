/** A generated project hands `developmentTelemetry` to each of its databases. */
import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { DatabaseWorkspaceMutator } from '../src/kernel/adapters/database/workspace-mutator.ts';
import { MemoryFileSystemAdapter } from '../src/kernel/adapters/scaffold/memory-fs.ts';
import {
  generateDrizzleDatabaseDenoJson,
  generateDrizzleEngineMod,
  generateMultiEngineDatabaseRegistry,
} from '../src/kernel/templates/drizzle/generate-drizzle-workspace.ts';

const ENGINES = ['postgres', 'mysql', 'mssql', 'sqlite', 'turso'] as const;

Deno.test('each engine module has the telemetry with its switch and can import it', () => {
  for (const engine of ENGINES) {
    const source = generateDrizzleEngineMod('main', 'app', engine);
    for (
      const part of [
        "} from '@netscript/database-drizzle/telemetry';",
        'export function developmentTelemetry(options: DevelopmentTelemetryOptions) {',
        'return recordSpans({ ...options, queryText: true });',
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
    const line = `telemetry: developmentTelemetry({ target: ${key}, spaces: registeredSpaces }),`;
    const one = generateMultiEngineDatabaseRegistry([{ configKey: 'main', engine }], 'main');
    assertEquals(one.split(line).length - 1, 1, engine);
    assertStringIncludes(one, '  developmentTelemetry,\n');
  }
  const two = generateMultiEngineDatabaseRegistry([
    { configKey: 'main', engine: 'mysql' },
    { configKey: 'reports', engine: 'mysql' },
  ], 'main');
  for (const key of ['main', 'reports']) {
    assertStringIncludes(
      two,
      `telemetry: developmentTelemetry({ target: "${key}", spaces: registeredSpaces }),`,
    );
  }
  const mixed = generateMultiEngineDatabaseRegistry([
    { configKey: 'main', engine: 'postgres' },
    { configKey: 'edge', engine: 'turso' },
  ], 'main');
  for (
    const part of [
      'developmentTelemetry as postgresTelemetry,',
      'telemetry: postgresTelemetry({ target: "main", spaces: postgresSpaces }),',
      'developmentTelemetry as tursoTelemetry,',
      'telemetry: tursoTelemetry({ target: targetKey, spaces: tursoSpaces }),',
    ]
  ) assertStringIncludes(mixed, part);
});

Deno.test('a project keeps working when its engine module has no telemetry to export', async () => {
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
  await fs.writeFile('/project/database/postgres/mod.ts', 'export { postgres };\n');
  await fs.writeFile(
    '/project/database/sqlite/mod.ts',
    generateDrizzleEngineMod('edge', 'app', 'sqlite'),
  );
  await mutator.regenerateDatabaseFacade('/project');
  const registry = await fs.readFile('/project/database/registry.ts');
  assertFalse(registry.includes('postgresTelemetry'));
  assertStringIncludes(registry, 'telemetry: sqliteTelemetry({ target: "edge"');
});
