import { assertEquals, assertLess, assertRejects, assertThrows } from '@std/assert';
import { join } from '@std/path';
import { DenoCommandAdapter } from '../../../src/adapters/commands/deno-command-adapter.ts';
import { createMaintainerInitCommand } from '../../../../src/maintainer/features/init/init-command.ts';
import { createInitCommand } from '../../../../src/public/features/init/init-command.ts';
import type { InitPipelineContext } from '../../../../src/kernel/application/scaffold/context.ts';

import { createSmokeProject } from '../../../src/application/builders/workspace/smoke-project-factory.ts';
import {
  createGeneratedAppCheckGates,
  createGeneratedCheckGates,
} from '../../../src/application/gates/scaffold/database-gates.ts';
import { createGeneratedQualityGates } from '../../../src/application/gates/scaffold/generated-quality-gate.ts';
import {
  ANY_PROBE_SOURCE,
  QUALITY_ANY_PROBE_PATH,
  QUALITY_PROBE_PATHS,
} from '../../../src/application/gates/scaffold/generated-quality-probes.ts';
import {
  createPreflightGates,
  createScaffoldGates,
} from '../../../src/application/gates/scaffold/scaffold-gates.ts';
import { GATE, SCAFFOLD } from '../../../src/domain/cli-surface.ts';
import {
  DATABASE,
  PACKAGE_SOURCE,
  PLUGIN,
  REPORT_FORMAT,
} from '../../../src/domain/extension-axes.ts';
import type { CommandGateDefinition } from '../../../src/domain/gate-definition.ts';
import type { RunContext, RunOptions } from '../../../src/domain/run-context.ts';

const PUBLISHED_TEST_VERSION = ['0', '0', '2'].join('.');

function unexpectedInitExecution(): never {
  throw new Error('Parser regression must not execute scaffold dependencies');
}

const parserContext: InitPipelineContext = {
  scaffolder: {
    scaffold: unexpectedInitExecution,
    scaffoldFile: unexpectedInitExecution,
    writeFile: unexpectedInitExecution,
    createDir: unexpectedInitExecution,
    exists: unexpectedInitExecution,
  },
  fs: {
    readFile: unexpectedInitExecution,
    writeFile: unexpectedInitExecution,
    exists: unexpectedInitExecution,
    stat: unexpectedInitExecution,
    createDir: unexpectedInitExecution,
    readDir: unexpectedInitExecution,
    remove: unexpectedInitExecution,
    copy: unexpectedInitExecution,
    walk: unexpectedInitExecution,
  },
  templateAdapter: {
    engine: 'parser-only',
    render: unexpectedInitExecution,
    renderFile: unexpectedInitExecution,
  },
  process: { exec: unexpectedInitExecution },
  formatter: {
    formatContent: unexpectedInitExecution,
    formatContents: unexpectedInitExecution,
    formatFiles: unexpectedInitExecution,
  },
  jsrResolver: { resolveImport: unexpectedInitExecution, resolveImports: unexpectedInitExecution },
  cwd: unexpectedInitExecution,
  resolveModeFields: unexpectedInitExecution,
  packagesAsWorkspaceMembers: unexpectedInitExecution,
  scaffoldWorkspacePackages: unexpectedInitExecution,
  scaffoldStarter: unexpectedInitExecution,
};

Deno.test('contributor scaffold init timeout terminates the child before it finishes', async () => {
  const root = await Deno.makeTempDir();
  const entrypoint = join(root, 'netscript-dev.ts');
  const finished = join(root, 'finished');
  try {
    await Deno.writeTextFile(
      entrypoint,
      `
await new Promise((resolve) => setTimeout(resolve, 8000));
await Deno.writeTextFile(${JSON.stringify(finished)}, 'finished');
console.log('grandchild-finished');
`,
    );
    const started = performance.now();
    const result = await new DenoCommandAdapter().run({
      command: scaffoldInitGate().command(createContext(entrypoint, PACKAGE_SOURCE.LOCAL)),
      cwd: Deno.cwd(),
      timeoutMs: 1000,
    });
    assertLess(performance.now() - started, 4000);
    assertEquals(result.code === 0, false);
    assertEquals(result.stdout.includes('grandchild-finished'), false);
    await assertRejects(() => Deno.stat(finished), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

for (const maintainer of [true, false]) {
  Deno.test(`scaffold init argv parses with the real ${maintainer ? 'maintainer' : 'public'} command`, async () => {
    for (const cache of [true, false]) {
      for (const database of [DATABASE.POSTGRES, DATABASE.SQLITE, DATABASE.MYSQL, DATABASE.MSSQL]) {
        const context = createContext(
          `/repo/packages/cli/bin/netscript${maintainer ? '-dev' : ''}.ts`,
          maintainer ? PACKAGE_SOURCE.LOCAL : PACKAGE_SOURCE.JSR,
          cache,
          database,
        );
        const argv = scaffoldInitGate().command(context);
        if (maintainer) {
          assertEquals(argv.slice(0, 4), ['deno', 'run', '-A', context.project.cliEntrypoint]);
          assertEquals(argv.includes('--no-agent'), false);
        }
        const command = maintainer
          ? createMaintainerInitCommand({
            initDependencies: {
              cwd: unexpectedInitExecution,
              detectMonorepoRoot: unexpectedInitExecution,
              runInit: unexpectedInitExecution,
              syncPackages: unexpectedInitExecution,
            },
          })
          : createInitCommand({
            initContext: parserContext,
            initAgent: () => Promise.reject(new Error('Agent installation must not run')),
            defaultProjectName: () => 'unused',
            prompt: {
              input: unexpectedInitExecution,
              confirm: unexpectedInitExecution,
              select: unexpectedInitExecution,
            },
          });
        // Replace execution only: keep the production option and positional argument schema.
        const parsed = await command.action(() => {}).throwErrors().parse(
          [...argv.slice(argv.indexOf('init') + 1)],
        );
        assertEquals(parsed.args, [context.project.projectName]);
        assertEquals(parsed.options, {
          ...(maintainer ? {} : { agent: false, listStarters: false }),
          service: true,
          path: context.project.smokeRoot,
          db: database,
          ...(cache ? {} : { cache: false }),
          serviceName: 'users',
          ci: true,
          yes: true,
          git: false,
          force: true,
          dryRun: false,
          aspire: true,
          nonInteractive: false,
          json: false,
        });
      }
    }
  });
}

Deno.test('Aspire preflight runs structured doctor through the durable receipt path', () => {
  const gate = createPreflightGates().find((entry) => entry.id === GATE.PREFLIGHT_ASPIRE);
  if (gate?.kind !== 'command') throw new Error('Expected Aspire preflight command gate.');
  const command = gate.command(
    createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL),
  );
  assertEquals(command.includes('cli-e2e-aspire-doctor'), true);
  assertEquals(command.includes('--child-report'), true);
  assertEquals(command.some((entry) => entry.endsWith('/preflight.aspire.json')), true);
});

Deno.test('generated explicit-any probe source remains byte-identical', () => {
  assertEquals(ANY_PROBE_SOURCE.length, 36);
  assertEquals(
    [...ANY_PROBE_SOURCE].map((character) => character.charCodeAt(0)),
    [
      101,
      120,
      112,
      111,
      114,
      116,
      32,
      99,
      111,
      110,
      115,
      116,
      32,
      95,
      95,
      113,
      117,
      97,
      108,
      105,
      116,
      121,
      65,
      110,
      121,
      58,
      32,
      97,
      110,
      121,
      32,
      61,
      32,
      49,
      59,
      10,
    ],
  );
});

Deno.test('--source jsr accepts the local public CLI binary', () => {
  const command = scaffoldInitGate().command(
    createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.JSR),
  );

  assertEquals(command.slice(0, 4), ['deno', 'run', '-A', '/repo/packages/cli/bin/netscript.ts']);
});

Deno.test('scaffold init command disables ambient agent initialization', () => {
  assertEquals(
    scaffoldInitGate().command(
      createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL),
    ),
    [
      'deno',
      'run',
      '-A',
      '/repo/packages/cli/bin/netscript.ts',
      'init',
      'prod-local-test',
      '--no-agent',
      '--path',
      '/repo/.llm/tmp/cli-e2e',
      '--db',
      'postgres',
      '--service',
      '--service-name',
      'users',
      '--ci',
      '--yes',
      '--no-git',
      '--force',
    ],
  );
});

Deno.test('scaffold runtime exercises the generated service port default', () => {
  const command = scaffoldInitGate().command(
    createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.JSR),
  );

  assertEquals(command.includes('--service-port'), false);
  assertEquals(command.includes('3001'), false);
});

Deno.test('scaffold init disables the cache exactly once', () => {
  const command = scaffoldInitGate().command(
    createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL, false),
  );

  assertEquals(command.filter((argument) => argument === '--cache=false'), ['--cache=false']);
});

Deno.test('--source jsr rejects the local contributor CLI binary', () => {
  assertThrows(
    () =>
      scaffoldInitGate().command(
        createContext('/repo/packages/cli/bin/netscript-dev.ts', PACKAGE_SOURCE.JSR),
      ),
    Error,
    '--source jsr requires --cli jsr:@netscript/cli@<version> or --cli packages/cli/bin/netscript.ts.',
  );
});

Deno.test('generated check runs the fresh scaffold workspace check task', () => {
  const gate = createGeneratedQualityGates().find((entry) =>
    entry.id === GATE.GENERATED_DENO_CHECK
  );
  if (!gate || gate.kind !== 'command') {
    throw new Error('Expected generated check gate to be a command gate.');
  }

  assertEquals(
    gate.command(createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL)),
    ['deno', 'task', 'check'],
  );
});

Deno.test('every generated workspace check uses the scoped quality task', () => {
  const context = createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL);
  assertEquals(
    createGeneratedCheckGates().map((gate) =>
      gate.kind === 'command' ? gate.command(context) : undefined
    ),
    [
      ['deno', 'task', 'check', '--skip-apphost'],
      ['deno', 'task', 'check', '--skip-apphost'],
      ['deno', 'task', 'check', '--skip-apphost'],
    ],
  );
});

Deno.test('generated app check runs every app check task through the app-check probe', () => {
  const context = createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL);
  const [gate] = createGeneratedAppCheckGates();
  if (!gate || gate.kind !== 'command') {
    throw new Error('Expected the generated app check gate to be a command gate.');
  }
  assertEquals(gate.id, GATE.GENERATED_APP_CHECK);
  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--allow-read',
    '--allow-run=deno',
    join('/repo', 'packages/cli/e2e/src/application/gates/scaffold/check-generated-apps.ts'),
    context.project.projectRoot,
  ]);
  assertEquals(gate.cwd(context), '/repo');
});

Deno.test('generated quality probes cover TS, TSX, plugin, background, and AppHost surfaces', () => {
  assertEquals(QUALITY_PROBE_PATHS, [
    'apps/__quality_probe__.ts',
    'apps/__quality_probe__.tsx',
    'services/__quality_probe__.ts',
    'contracts/__quality_probe__.ts',
    'plugins/__quality_probe__.ts',
    'workers/__quality_probe__.ts',
    'sagas/__quality_probe__.ts',
    'triggers/__quality_probe__.ts',
    'streams/__quality_probe__.ts',
    'aspire/.helpers/__quality_probe__.mts',
  ]);
  assertEquals(QUALITY_ANY_PROBE_PATH, 'apps/__quality_any_probe__.ts');
  assertEquals(
    createGeneratedQualityGates().map((gate) => gate.id),
    [
      GATE.SCAFFOLD_DESIGN_PRODUCTION_EXCLUSION,
      GATE.GENERATED_QUALITY_NEGATIVE,
      GATE.GENERATED_DENO_CHECK,
      GATE.GENERATED_DENO_LINT,
      GATE.GENERATED_DENO_FMT_CHECK,
    ],
  );
});

Deno.test('design production exclusion gate targets the generated Fresh app', () => {
  const gate = createGeneratedQualityGates().find((entry) =>
    entry.id === GATE.SCAFFOLD_DESIGN_PRODUCTION_EXCLUSION
  );
  if (!gate || gate.kind !== 'command') {
    throw new Error('Expected design production exclusion gate to be a command gate.');
  }

  const context = createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL);
  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--allow-read',
    '--allow-write',
    '--allow-run=deno',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts',
    '/repo/.llm/tmp/cli-e2e/prod-local-test/apps/prod-local-test-web',
    '--design-production-exclusion',
  ]);
  assertEquals(gate.cwd?.(context), '/repo');
});

Deno.test('scaffold contract add gate targets the generated workspace', () => {
  const gate = createScaffoldGates({ plugins: [], samples: false }).find((entry) =>
    entry.id === GATE.CONTRACT_ADD
  );
  if (!gate || gate.kind !== 'command') {
    throw new Error('Expected contract add gate to be a command gate.');
  }

  assertEquals(
    gate.command(createContext('/repo/packages/cli/bin/netscript.ts', PACKAGE_SOURCE.LOCAL)),
    [
      'deno',
      'run',
      '-A',
      '/repo/packages/cli/bin/netscript.ts',
      'contract',
      'add',
      'catalog-items',
      '--path',
      '/repo/.llm/tmp/cli-e2e/prod-local-test',
    ],
  );
});

Deno.test('published AI lifecycle gate reuses the published CLI version', () => {
  const gate = createScaffoldGates({ plugins: [PLUGIN.AI], samples: false }).find((entry) =>
    entry.id === GATE.SCAFFOLD_PLUGIN_AI_LIFECYCLE
  );
  if (!gate || gate.kind !== 'command') {
    throw new Error('Expected AI lifecycle gate to be a command gate.');
  }

  const command = gate.command(
    createContext(`jsr:@netscript/cli@${PUBLISHED_TEST_VERSION}`, PACKAGE_SOURCE.JSR),
  );
  assertEquals(command, [
    'deno',
    'run',
    '-A',
    '--minimum-dependency-age=0',
    `https://jsr.io/@netscript/plugin-ai/${PUBLISHED_TEST_VERSION}/cli.ts`,
    'add',
    'tool',
    'e2e-tool',
    '--workspaceRoot=/repo/.llm/tmp/cli-e2e/prod-local-test',
  ]);
});

function scaffoldInitGate(): CommandGateDefinition {
  const gate = createScaffoldGates({ plugins: [], samples: false }).find((entry) =>
    entry.id === GATE.SCAFFOLD_INIT
  );
  if (!gate || gate.kind !== 'command') {
    throw new Error('Expected scaffold init gate to be a command gate.');
  }
  return gate;
}

function createContext(
  cliEntrypoint: string,
  packageSource: RunOptions['packageSource'],
  cache = true,
  database: RunOptions['database'] = DATABASE.POSTGRES,
): RunContext {
  const options: RunOptions = {
    repoRoot: '/repo',
    cliEntrypoint,
    smokeRoot: '/repo/.llm/tmp/cli-e2e',
    projectName: 'prod-local-test',
    database,
    packageSource,
    plugins: [],
    samples: false,
    cache,
    cleanup: true,
    format: REPORT_FORMAT.PRETTY,
    commandTimeoutMs: 1,
    httpTimeoutMs: 1,
  };
  return {
    request: {
      suiteId: SCAFFOLD.RUNTIME,
      options,
    },
    project: createSmokeProject(options),
  };
}
