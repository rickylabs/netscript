import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';

import { MemoryFileSystemAdapter } from '../../scaffold/memory-fs.ts';
import { ScaffoldValidationError } from '../../../domain/errors.ts';
import type { DbOperationRequest, DiscoveredDatabase } from '../../../domain/db-engine.ts';
import {
  DbWorkspaceTaskRunner,
  type DenoTaskSpawner,
  resolveDbTaskOperation,
} from './workspace-task-runner.ts';

const POSTGRES: DiscoveredDatabase = {
  configKey: 'main',
  engine: 'postgres',
  driver: 'drizzle',
  databaseName: 'app-db',
  workspaceDir: 'database/postgres',
  enabled: true,
};
const SQLITE: DiscoveredDatabase = {
  configKey: 'sqlite',
  engine: 'sqlite',
  driver: 'drizzle',
  databaseName: 'app.db',
  workspaceDir: 'database/sqlite',
  enabled: true,
};

interface SpawnCall {
  readonly task: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
}

function recordingSpawner(codes: readonly number[] = []): {
  readonly calls: SpawnCall[];
  readonly spawn: DenoTaskSpawner;
} {
  const calls: SpawnCall[] = [];
  return {
    calls,
    spawn: (task, options) => {
      calls.push({ task, cwd: options.cwd, env: options.env });
      return Promise.resolve(codes[calls.length - 1] ?? 0);
    },
  };
}

async function workspaceWithTasks(
  ...entries: readonly [string, readonly string[]][]
): Promise<MemoryFileSystemAdapter> {
  const fs = new MemoryFileSystemAdapter();
  for (const [workspaceDir, tasks] of entries) {
    await fs.writeFile(
      `/project/${workspaceDir}/deno.json`,
      JSON.stringify({ tasks: Object.fromEntries(tasks.map((task) => [task, 'deno run x.ts'])) }),
    );
  }
  return fs;
}

function request(overrides: Partial<DbOperationRequest> = {}): DbOperationRequest {
  return {
    operation: 'seed',
    target: { kind: 'single', database: POSTGRES },
    projectRoot: '/project',
    interactive: false,
    ...overrides,
  };
}

Deno.test('resolveDbTaskOperation maps CLI verbs onto Drizzle workspace tasks', () => {
  assertEquals(resolveDbTaskOperation('init'), 'migrate');
  assertEquals(resolveDbTaskOperation('deploy'), 'migrate');
  assertEquals(resolveDbTaskOperation('migrate'), 'migrate');
  assertEquals(resolveDbTaskOperation('validate'), 'check');
  assertEquals(resolveDbTaskOperation('introspect'), 'pull');
  assertEquals(resolveDbTaskOperation('seed'), 'seed');
  assertEquals(resolveDbTaskOperation('generate'), 'generate');
});

Deno.test('DbWorkspaceTaskRunner runs the Drizzle task in the database workspace', async () => {
  const fs = await workspaceWithTasks(['database/postgres', ['db:seed']]);
  const spawner = recordingSpawner();

  const code = await new DbWorkspaceTaskRunner(fs, spawner.spawn).execute(request());

  assertEquals(code, 0);
  assertEquals(spawner.calls, [{
    task: 'db:seed',
    cwd: '/project/database/postgres',
    env: {
      NETSCRIPT_DB_DRIVER: 'drizzle',
      NETSCRIPT_DB_OPERATION: 'seed',
      NETSCRIPT_DB_TASK_OPERATION: 'seed',
      NETSCRIPT_DB_TARGET: 'main',
      NETSCRIPT_MIGRATION_INTERACTIVE: 'false',
    },
  }]);
});

Deno.test('DbWorkspaceTaskRunner forwards migration name and space id via NETSCRIPT_DB_* env', async () => {
  const fs = await workspaceWithTasks([
    'database/postgres',
    ['db:generate', 'db:migrate'],
  ]);
  const spawner = recordingSpawner();
  const runner = new DbWorkspaceTaskRunner(fs, spawner.spawn);

  await runner.execute(
    request({ operation: 'generate', migrationName: 'add-users', spaceId: 'ns_sagas' }),
  );
  await runner.execute(request({ operation: 'migrate' }));

  assertEquals(spawner.calls.map((call) => call.task), ['db:generate', 'db:migrate']);
  assertEquals(spawner.calls[0].env.NETSCRIPT_DB_MIGRATION_NAME, 'add-users');
  assertEquals(spawner.calls[0].env.NETSCRIPT_DB_SPACE, 'ns_sagas');
  assertEquals(spawner.calls[1].env.NETSCRIPT_DB_MIGRATION_NAME, undefined);
  assertEquals(spawner.calls[1].env.NETSCRIPT_DB_SPACE, undefined);
});

Deno.test('DbWorkspaceTaskRunner stops at the first failing database', async () => {
  const fs = await workspaceWithTasks(
    ['database/postgres', ['db:generate']],
    ['database/sqlite', ['db:generate']],
  );
  const spawner = recordingSpawner([3, 0]);

  const code = await new DbWorkspaceTaskRunner(fs, spawner.spawn).execute(request({
    operation: 'generate',
    target: { kind: 'all', databases: [POSTGRES, SQLITE] },
  }));

  assertEquals(code, 3);
  assertEquals(spawner.calls.map((call) => call.task), ['db:generate']);
});

Deno.test('DbWorkspaceTaskRunner opens studio for the first target only', async () => {
  const fs = await workspaceWithTasks(
    ['database/postgres', ['db:studio']],
    ['database/sqlite', ['db:studio']],
  );
  const spawner = recordingSpawner();

  await new DbWorkspaceTaskRunner(fs, spawner.spawn).execute(request({
    operation: 'studio',
    target: { kind: 'all', databases: [POSTGRES, SQLITE] },
  }));

  assertEquals(spawner.calls.map((call) => call.task), ['db:studio']);
});

Deno.test('DbWorkspaceTaskRunner refuses with the remedy when the workspace task is missing', async () => {
  for (
    const fs of [
      new MemoryFileSystemAdapter(),
      await workspaceWithTasks(['database/postgres', ['db:generate']]),
    ]
  ) {
    const spawner = recordingSpawner();
    const error = await assertRejects(
      () => new DbWorkspaceTaskRunner(fs, spawner.spawn).execute(request()),
      ScaffoldValidationError,
    );
    assertStringIncludes(error.message, 'no Aspire AppHost');
    assertStringIncludes(error.message, "'deno task --cwd database/postgres db:seed'");
    assertStringIncludes(error.message, 'MAIN_URI or DATABASE_URL');
    assertEquals(spawner.calls, []);
  }
});

Deno.test('#2923: DbWorkspaceTaskRunner supplies placeholder DB URLs for offline validate/generate when unset', async () => {
  const fs = await workspaceWithTasks([
    'database/postgres',
    ['db:check', 'db:generate'],
  ]);
  const spawner = recordingSpawner();
  const runner = new DbWorkspaceTaskRunner(fs, spawner.spawn, {
    offline: true,
    baseEnv: {},
  });

  await runner.execute(request({ operation: 'validate' }));
  await runner.execute(request({ operation: 'generate' }));

  assertEquals(spawner.calls.map((c) => c.task), ['db:check', 'db:generate']);
  assertEquals(
    spawner.calls[0].env.MAIN_URI,
    'postgresql://offline:offline@127.0.0.1:5432/offline',
  );
  assertEquals(
    spawner.calls[0].env.DATABASE_URL,
    'postgresql://offline:offline@127.0.0.1:5432/offline',
  );

  // When a URL is already set in the caller's environment, offline mode does not override it.
  const spawnerWithEnv = recordingSpawner();
  const runnerWithEnv = new DbWorkspaceTaskRunner(fs, spawnerWithEnv.spawn, {
    offline: true,
    baseEnv: { DATABASE_URL: 'postgresql://caller@localhost:5432/mydb' },
  });
  await runnerWithEnv.execute(request({ operation: 'validate' }));
  assertEquals(spawnerWithEnv.calls[0].env.DATABASE_URL, undefined);
  assertEquals(spawnerWithEnv.calls[0].env.MAIN_URI, undefined);
});
