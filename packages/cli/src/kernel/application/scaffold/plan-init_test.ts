import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { join } from '@std/path';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';

import { InMemoryScaffolder } from '../testing/in-memory-scaffolder.ts';
import { DeployTargetRegistry } from '../registries/deploy-target-registry.ts';
import type {
  DeployTargetOperation,
  DeployTargetPort,
  DeployTargetRequest,
  DeployTargetResult,
} from '../../domain/deploy/deploy-target-port.ts';
import type { DenoDeployTargetDefaults } from '../../domain/deploy/deno-deploy-target.ts';
import type { ValidatedInitOptions } from '../../domain/scaffold/scaffold-options.ts';
import type { BuildResult } from '../../domain/deploy/compile-target.ts';
import type { ResolvedConfig } from '../../domain/resolved-config.ts';
import type { PublicCommandDependencies } from '../../../public/features/root/public-command-dependencies.ts';
import { createDeployCommand } from '../../../public/features/deploy/deploy-group.ts';
import { netscriptJsrSpecifier } from '../../constants/jsr-specifiers.ts';
import { SCAFFOLD_APP_CATALOG } from '../../constants/scaffold/scaffold-app-catalog.ts';
import { SCAFFOLD_DEFAULTS } from '../../constants/scaffold/scaffold-defaults.ts';
import { SCAFFOLD_VERSIONS } from '../../constants/scaffold/scaffold-versions.ts';
import type { InitPipelineContext } from './context.ts';
import { scaffoldRoot } from './plan-init.ts';

function options(
  overrides: Partial<ValidatedInitOptions> = {},
): ValidatedInitOptions {
  return {
    name: 'deploy-app',
    appName: 'dashboard',
    targetPath: '/workspace/deploy-app',
    importMode: 'jsr',
    editor: 'none',
    force: false,
    ci: true,
    dryRun: false,
    noGit: true,
    noAspire: false,
    dbEngine: 'none',
    cache: true,
    cacheBackend: 'redis',
    includeExampleService: false,
    modelName: 'User',
    ...overrides,
  };
}

function context(scaffolder: InMemoryScaffolder): InitPipelineContext {
  const formatter: GeneratedSourceFormatterPort = {
    formatContent: (_path, content) => Promise.resolve(content),
    formatContents: (files) => Promise.resolve(files.map((file) => file.content)),
    formatFiles: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }),
  };
  return {
    scaffolder,
    formatter,
    packagesAsWorkspaceMembers: () => false,
  } as unknown as InitPipelineContext;
}

function fakeDeployTarget(key: string): DeployTargetPort {
  const handler =
    (operation: DeployTargetOperation) =>
    (_request: DeployTargetRequest): Promise<DeployTargetResult> =>
      Promise.resolve({
        target: key,
        operation,
        message: `${key} ${operation} ok`,
      });
  return {
    key,
    label: key,
    operations: ['plan', 'up', 'down', 'status', 'logs'],
    plan: handler('plan'),
    up: handler('up'),
    down: handler('down'),
    status: handler('status'),
    logs: handler('logs'),
  };
}

function fakeDeployDependencies(): PublicCommandDependencies {
  const buildResult: BuildResult = {
    success: true,
    outputDir: '.deploy',
    compilations: [],
    durationMs: 0,
    errors: [],
  };
  return {
    deployBuildDependencies: {
      loadConfig: () => Promise.resolve({} as ResolvedConfig),
      buildWindowsDeployment: () => Promise.resolve(buildResult),
    },
    loadConfig: () => Promise.resolve({ deploy: {} }),
    resolveProjectRoot: (projectRoot?: string) => Promise.resolve(projectRoot ?? '/workspace'),
    manifestPort: {
      resolve: () =>
        Promise.reject(
          new Error('manifest resolution is not used by this test'),
        ),
    },
    osServices: {},
    deployTargets: new DeployTargetRegistry([
      ['compose', fakeDeployTarget('compose')],
      ['docker', fakeDeployTarget('docker')],
    ]),
    denoDeployTargetFactory: (_defaults: DenoDeployTargetDefaults) =>
      fakeDeployTarget('deno-deploy'),
  } as unknown as PublicCommandDependencies;
}

function shellWords(input: string): string[] {
  const words: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of input.matchAll(pattern)) {
    words.push(match[1] ?? match[2] ?? match[3]);
  }
  return words;
}

function extractDeployInvocations(workflow: string): string[][] {
  const invocations: string[][] = [];
  const lines = workflow.split(/\r?\n/);
  let shellArgs: string[] | undefined;
  const optionalShellArgs: string[] = [];

  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index].trim();
    if (trimmed === 'args=(') {
      shellArgs = [];
      for (index++; index < lines.length; index++) {
        const argLine = lines[index].trim();
        if (argLine === ')') break;
        shellArgs.push(...shellWords(argLine));
      }
      continue;
    }

    if (trimmed.startsWith('args+=(') && trimmed.endsWith(')')) {
      optionalShellArgs.push(
        ...shellWords(trimmed.slice('args+=('.length, -1)),
      );
      continue;
    }

    if (trimmed === `deno x -A ${netscriptJsrSpecifier('cli')} "\${args[@]}"`) {
      if (!shellArgs) {
        throw new Error('Found args invocation before args array declaration.');
      }
      invocations.push(shellArgs);
      if (optionalShellArgs.length > 0) {
        invocations.push([...shellArgs, ...optionalShellArgs]);
      }
      continue;
    }

    if (!trimmed.startsWith(`deno x -A ${netscriptJsrSpecifier('cli')} `)) {
      continue;
    }

    const commandLines = [trimmed];
    for (let cursor = index + 1; cursor < lines.length; cursor++) {
      const continuation = lines[cursor].trim();
      if (continuation === '') break;
      commandLines.push(continuation);
      index = cursor;
    }
    invocations.push(shellWords(commandLines.join(' ')).slice(4));
  }

  return invocations.filter((args) => args[0] === 'deploy');
}

Deno.test('scaffoldRoot emits CI/CD workflow templates for shipped deploy targets', async () => {
  const scaffolder = new InMemoryScaffolder();
  const result = await scaffoldRoot(context(scaffolder), options());
  const workflowsRoot = join('/workspace/deploy-app', '.github', 'workflows');
  const composePath = join(workflowsRoot, 'deploy-compose-ghcr.yml');
  const denoDeployPath = join(workflowsRoot, 'deploy-deno-deploy.yml');
  const bareMetalPath = join(workflowsRoot, 'deploy-bare-metal.yml');

  assert(result.filesCreated.includes(composePath));
  assert(result.filesCreated.includes(denoDeployPath));
  assert(result.filesCreated.includes(bareMetalPath));

  const compose = scaffolder.files.get(composePath);
  const denoDeploy = scaffolder.files.get(denoDeployPath);
  const bareMetal = scaffolder.files.get(bareMetalPath);

  assertStringIncludes(compose ?? '', 'deploy compose plan');
  assertStringIncludes(compose ?? '', netscriptJsrSpecifier('cli'));
  assertStringIncludes(
    compose ?? '',
    `dotnet tool install Aspire.Cli --version ${SCAFFOLD_VERSIONS.ASPIRE_SDK}`,
  );
  assert(
    (compose ?? '').indexOf('dotnet tool install Aspire.Cli') <
      (compose ?? '').indexOf('aspire restore'),
  );
  assertStringIncludes(compose ?? '', '--clear-cache');
  assertStringIncludes(compose ?? '', 'ghcr.io');
  assert(!compose?.includes('~/.aspire/deployments'));

  assertStringIncludes(denoDeploy ?? '', 'deploy deno-deploy up');
  assertStringIncludes(denoDeploy ?? '', netscriptJsrSpecifier('cli'));
  assertStringIncludes(denoDeploy ?? '', 'DENO_DEPLOY_TOKEN');

  assertStringIncludes(bareMetal ?? '', 'deploy build');
  assertStringIncludes(bareMetal ?? '', netscriptJsrSpecifier('cli'));
  assertStringIncludes(bareMetal ?? '', '--output-dir');
  assertStringIncludes(bareMetal ?? '', 'actions/upload-artifact');
  assertEquals(scaffolder.directories.has('/workspace/deploy-app'), true);
});

Deno.test('scaffoldRoot writes and bookkeeps a self-contained root tsconfig', async () => {
  const scaffolder = new InMemoryScaffolder();
  const first = await scaffoldRoot(context(scaffolder), options());
  const tsconfigPath = '/workspace/deploy-app/tsconfig.json';
  const tsconfig = JSON.parse(scaffolder.files.get(tsconfigPath) ?? '{}');

  assert(first.filesCreated.includes(tsconfigPath));
  assertEquals(tsconfig, { files: [] });
  assert(!('extends' in tsconfig));

  const second = await scaffoldRoot(context(scaffolder), options());
  assert(second.filesSkipped.includes(tsconfigPath));
});

Deno.test('#966 scaffoldRoot keeps source appsettings tracked by git', async () => {
  const scaffolder = new InMemoryScaffolder();
  await scaffoldRoot(context(scaffolder), options());

  const gitignore = scaffolder.files.get('/workspace/deploy-app/.gitignore') ??
    '';
  assertEquals(gitignore.split(/\r?\n/).includes('appsettings.json'), false);
});

Deno.test('scaffoldRoot emits the Aspire CLI task runner only for Aspire workspaces', async () => {
  const scaffolder = new InMemoryScaffolder();
  const result = await scaffoldRoot(context(scaffolder), options());
  const taskPath = '/workspace/deploy-app/.netscript/aspire-cli.ts';

  assert(result.filesCreated.includes(taskPath));
  assertStringIncludes(
    scaffolder.files.get(taskPath) ?? '',
    '// GENERATED BY @netscript/cli. DO NOT EDIT.',
  );
  assertStringIncludes(
    scaffolder.files.get(taskPath) ?? '',
    'aspire otel <sub> <resource> --dashboard-url <url>',
  );

  const noAspireScaffolder = new InMemoryScaffolder();
  const noAspireResult = await scaffoldRoot(
    context(noAspireScaffolder),
    options({ noAspire: true }),
  );
  assert(!noAspireResult.filesCreated.includes(taskPath));
  assertEquals(noAspireScaffolder.files.has(taskPath), false);
});

Deno.test('scaffoldRoot always emits dependency and quality preflights with the Deno pin', async () => {
  for (const noAspire of [false, true]) {
    const scaffolder = new InMemoryScaffolder();
    const result = await scaffoldRoot(
      context(scaffolder),
      options({ noAspire }),
    );
    const verifierPath = '/workspace/deploy-app/.netscript/verify-node-modules.ts';
    const closureVerifierPath =
      '/workspace/deploy-app/apps/dashboard/.netscript/verify-dependency-closure.ts';
    const qualityRunnerPath = '/workspace/deploy-app/.netscript/quality-runner.ts';
    const packageJsonPath = '/workspace/deploy-app/package.json';

    assert(result.filesCreated.includes(verifierPath));
    assertStringIncludes(
      scaffolder.files.get(verifierPath) ?? '',
      'Deno npm materialization is incomplete.',
    );
    assert(result.filesCreated.includes(closureVerifierPath));
    assertStringIncludes(
      scaffolder.files.get(closureVerifierPath) ?? '',
      'NetScript dependency closure is incoherent.',
    );
    assert(result.filesCreated.includes(qualityRunnerPath));
    assertStringIncludes(
      scaffolder.files.get(qualityRunnerPath) ?? '',
      "const MODES = ['check', 'lint', 'fmt-check', 'fmt-write'] as const;",
    );
    assert(result.filesCreated.includes(packageJsonPath));
    assertEquals(JSON.parse(scaffolder.files.get(packageJsonPath) ?? '{}'), {
      private: true,
      engines: { deno: SCAFFOLD_DEFAULTS.DENO_VERSION },
    });
  }
});

Deno.test('local scaffold keeps plugin peers on the generated app’s Vite and Preact versions', async () => {
  const scaffolder = new InMemoryScaffolder();
  const local = options({ importMode: 'local', localBase: '../../..' });
  await scaffoldRoot(context(scaffolder), local);
  const manifest = JSON.parse(scaffolder.files.get(join(local.targetPath, 'package.json')) ?? '{}');
  assertEquals(manifest.overrides, {
    vite: SCAFFOLD_APP_CATALOG.VITE,
    preact: SCAFFOLD_APP_CATALOG.PREACT,
  });
});

Deno.test('scaffoldRoot emits deploy workflow invocations accepted by the real deploy parser', async () => {
  const scaffolder = new InMemoryScaffolder();
  await scaffoldRoot(context(scaffolder), options());
  const workflowContents = [...scaffolder.files.entries()]
    .filter(([path]) => path.includes('/.github/workflows/'))
    .map(([, content]) => content);
  const invocations = workflowContents.flatMap(extractDeployInvocations);

  assertEquals(invocations, [
    [
      'deploy',
      'compose',
      'plan',
      '--project-root',
      '.',
      '--output-dir',
      '.deploy/compose',
      '--environment',
      '$DEPLOY_ENVIRONMENT',
      '--non-interactive',
    ],
    [
      'deploy',
      'docker',
      'up',
      '--project-root',
      '.',
      '--environment',
      '$DEPLOY_ENVIRONMENT',
      '--clear-cache',
      '--non-interactive',
    ],
    [
      'deploy',
      'deno-deploy',
      'up',
      '--org',
      '$DENO_DEPLOY_ORG',
      '--app',
      '$DENO_DEPLOY_APP',
    ],
    [
      'deploy',
      'deno-deploy',
      'up',
      '--org',
      '$DENO_DEPLOY_ORG',
      '--app',
      '$DENO_DEPLOY_APP',
      '--prod',
    ],
    ['deploy', 'build', '--output-dir', '${{ matrix.deploy_dir }}'],
  ]);

  for (const args of invocations) {
    const command = createDeployCommand(fakeDeployDependencies()).noExit()
      .throwErrors();
    await command.parse(args.slice(1));
  }
});

Deno.test('scaffoldRoot omits Aspire-backed compose CI when --no-aspire is used', async () => {
  const scaffolder = new InMemoryScaffolder();
  const result = await scaffoldRoot(
    context(scaffolder),
    options({ noAspire: true }),
  );
  const workflowsRoot = join('/workspace/deploy-app', '.github', 'workflows');

  assert(
    !result.filesCreated.includes(
      join(workflowsRoot, 'deploy-compose-ghcr.yml'),
    ),
  );
  assert(
    result.filesCreated.includes(join(workflowsRoot, 'deploy-deno-deploy.yml')),
  );
  assert(
    result.filesCreated.includes(join(workflowsRoot, 'deploy-bare-metal.yml')),
  );
});

// #1996: --no-aspire projects must carry the config every operating command reads.
Deno.test('scaffoldRoot writes an Aspire-free appsettings.json when --no-aspire is used', async () => {
  const scaffolder = new InMemoryScaffolder();
  const result = await scaffoldRoot(
    context(scaffolder),
    options({
      noAspire: true,
      dbEngine: 'postgres',
      includeExampleService: true,
      serviceName: 'probe-svc',
      servicePort: 61432,
    }),
  );
  const appsettingsPath = '/workspace/deploy-app/appsettings.json';

  assert(result.filesCreated.includes(appsettingsPath));
  const netScript = JSON.parse(scaffolder.files.get(appsettingsPath) ?? '{}').NetScript;
  assertEquals(netScript.Name, 'deploy-app');
  assertEquals(netScript.Databases.postgres.Mode, 'External');
  assertEquals(netScript.Services['probe-svc'].Port, 61432);
  assertEquals(netScript.Apps, undefined);
  assertEquals(netScript.Tools, undefined);
  assertEquals(netScript.Otel, undefined);
});
