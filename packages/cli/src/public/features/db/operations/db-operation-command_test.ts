import { assertEquals, assertRejects } from '@std/assert';
import { join } from '@std/path';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../../../../kernel/adapters/database/scaffolder.ts';
import { DatabaseWorkspaceMutator } from '../../../../kernel/adapters/database/workspace-mutator.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../kernel/application/registries/template-registry.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import { DbCliExitError } from '../../../../kernel/domain/errors/db-cli-exit-codes.ts';
import { addDb } from '../add/add-db.ts';
import { createDbOperationCommand, runDbOperation } from './db-operation-command.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();

Deno.test('DB operation command no longer requires a transient AppHost workspace mutator', () => {
  const command = createDbOperationCommand('seed', 'Seed database', {
    cwd: () => '/workspace',
  });

  assertEquals(command.getName(), 'seed');
});

Deno.test('runDbOperation fails closed with actionable guidance for legacy db resolve commands', async () => {
  const projectRoot = await Deno.makeTempDir({ prefix: 'ns-db-resolve-test-' });
  try {
    await Deno.writeTextFile(
      join(projectRoot, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          PrimaryDatabase: 'main',
          Databases: {
            main: { Enabled: true, Engine: 'Postgres', DatabaseName: 'demo-db' },
          },
        },
      }),
    );

    for (const op of ['resolve-applied', 'resolve-rolled-back'] as const) {
      await assertRejects(
        () =>
          runDbOperation(
            op,
            { projectRoot, migrationName: '0001_init' },
            { cwd: () => projectRoot },
          ),
        ScaffoldValidationError,
        'netscript db check --live',
      );
    }
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
});

Deno.test('runDbOperation rejects combining --url with --db all across multiple targets', async () => {
  const projectRoot = await Deno.makeTempDir({ prefix: 'ns-db-all-url-test-' });
  try {
    await Deno.writeTextFile(
      join(projectRoot, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          PrimaryDatabase: 'main',
          Databases: {
            main: { Enabled: true, Engine: 'Sqlite', DatabaseName: 'main.sqlite' },
            analytics: { Enabled: true, Engine: 'Sqlite', DatabaseName: 'analytics.sqlite' },
          },
        },
      }),
    );

    await assertRejects(
      () =>
        runDbOperation(
          'status',
          { projectRoot, db: 'all', url: 'file:override.sqlite' },
          { cwd: () => projectRoot },
        ),
      ScaffoldValidationError,
      'Cannot combine --url with a multi-target selection (--db all)',
    );
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
});

Deno.test('runDbOperation with --db all --json emits a single aggregated JSON document', async () => {
  const projectRoot = await Deno.makeTempDir({ prefix: 'ns-db-all-json-test-' });
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  const dbScaffolder = new DatabaseScaffolder(scaffolder, fs, templateAdapter);
  const workspaceMutator = new DatabaseWorkspaceMutator(fs, scaffolder, templateAdapter, {
    formatContent: (c: string) => Promise.resolve(c),
    formatContents: (files: readonly { readonly content: string }[]) =>
      Promise.resolve(files.map((f) => f.content)),
    formatFiles: () => Promise.resolve({ success: true, code: 0, stdout: '', stderr: '' }),
  });

  const captured: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    captured.push(args.map(String).join(' '));
  };
  try {
    await fs.writeFile(
      join(projectRoot, 'deno.json'),
      JSON.stringify({ workspace: [] }, null, 2) + '\n',
    );
    await fs.writeFile(
      join(projectRoot, 'appsettings.json'),
      JSON.stringify({ NetScript: { Name: 'demo', Databases: {} } }, null, 2) + '\n',
    );
    const deps = {
      fs,
      databaseScaffolder: dbScaffolder,
      workspaceMutator,
      regenerateHelpers: () => Promise.resolve([]),
    };
    await addDb({ engine: 'sqlite', projectRoot, overwrite: false }, deps);
    await addDb({ engine: 'sqlite', configKey: 'analytics', projectRoot, overwrite: false }, deps);

    const code = await runDbOperation(
      'check',
      { projectRoot, db: 'all', json: true },
      { cwd: () => projectRoot },
    );
    assertEquals(code, 0);
    assertEquals(captured.length, 1, 'Expected strictly one JSON document on stdout');
    const parsed = JSON.parse(captured[0]!) as {
      ok: boolean;
      exitCode: number;
      verb: string;
      targets: Array<{ target: string; ok: boolean }>;
    };
    assertEquals(parsed.ok, true);
    assertEquals(parsed.exitCode, 0);
    assertEquals(parsed.verb, 'check');
    assertEquals(parsed.targets.map((t) => t.target), ['main', 'analytics']);
  } finally {
    console.log = origLog;
    await Deno.remove(projectRoot, { recursive: true });
  }
});

Deno.test('runDbOperation with --db all --json emits one failing JSON document and raises non-zero DbCliExitError', async () => {
  const projectRoot = await Deno.makeTempDir({ prefix: 'ns-db-all-json-fail-test-' });
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  const dbScaffolder = new DatabaseScaffolder(scaffolder, fs, templateAdapter);
  const workspaceMutator = new DatabaseWorkspaceMutator(fs, scaffolder, templateAdapter, {
    formatContent: (c: string) => Promise.resolve(c),
    formatContents: (files: readonly { readonly content: string }[]) =>
      Promise.resolve(files.map((f) => f.content)),
    formatFiles: () => Promise.resolve({ success: true, code: 0, stdout: '', stderr: '' }),
  });

  const captured: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    captured.push(args.map(String).join(' '));
  };
  try {
    await fs.writeFile(
      join(projectRoot, 'deno.json'),
      JSON.stringify({ workspace: [] }, null, 2) + '\n',
    );
    await fs.writeFile(
      join(projectRoot, 'appsettings.json'),
      JSON.stringify({ NetScript: { Name: 'demo', Databases: {} } }, null, 2) + '\n',
    );
    const deps = {
      fs,
      databaseScaffolder: dbScaffolder,
      workspaceMutator,
      regenerateHelpers: () => Promise.resolve([]),
    };
    await addDb({ engine: 'sqlite', projectRoot, overwrite: false }, deps);
    await addDb(
      { engine: 'postgres', configKey: 'analytics', projectRoot, overwrite: false },
      deps,
    );

    // Tamper with the postgres target's canonical snapshot so the second target fails `check`.
    await fs.writeFile(
      join(projectRoot, 'database', 'postgres', 'spaces', 'app', 'snapshot.json'),
      '{"broken":true}\n',
    );

    const err = await assertRejects(
      () =>
        runDbOperation(
          'check',
          { projectRoot, db: 'all', json: true },
          { cwd: () => projectRoot },
        ),
      DbCliExitError,
    );
    assertEquals(err.exitCode !== 0, true, 'Expected non-zero DbCliExitError exitCode');
    assertEquals(err.silent, true, 'Expected silent DbCliExitError under --json');
    assertEquals(captured.length, 1, 'Expected strictly one JSON document on stdout');
    const parsed = JSON.parse(captured[0]!) as {
      ok: boolean;
      exitCode: number;
      verb: string;
      targets: Array<{ target: string; ok: boolean; exitCode: number }>;
    };
    assertEquals(parsed.ok, false);
    assertEquals(parsed.exitCode, err.exitCode);
    assertEquals(parsed.verb, 'check');
    assertEquals(parsed.targets.map((t) => t.target), ['main', 'analytics']);
    assertEquals(parsed.targets[0]?.ok, true);
    assertEquals(parsed.targets[1]?.ok, false);
  } finally {
    console.log = origLog;
    await Deno.remove(projectRoot, { recursive: true });
  }
});
