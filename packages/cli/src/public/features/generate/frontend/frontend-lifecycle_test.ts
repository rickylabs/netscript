import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { FilesystemWalker, RegistryEmitter } from '@netscript/plugin/sdk';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { DenoGeneratedSourceFormatter } from '../../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import { DenoProjectStage } from '../../../../kernel/adapters/runtime/file-system/deno-project-stage.ts';
import { Scaffolder } from '../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../kernel/adapters/scaffold/template-adapter.ts';
import { PluginRegistryScaffolder } from '../../../../kernel/adapters/plugin/registry-scaffolder.ts';
import { PluginWorkspaceMutator } from '../../../../kernel/adapters/plugin/workspace-mutator.ts';
import { createContributionExtractor } from '../../../../kernel/adapters/plugin/contribution-extractor.ts';
import { PluginKindRegistry } from '../../../../kernel/application/registries/plugin-kind-registry.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../kernel/application/registries/template-registry.ts';
import { ConfigError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import {
  installPlugin,
  type InstallPluginDependencies,
  resolveLocalPluginDescriptor,
} from '../../plugins/install/install-plugin.ts';
import { removePlugin } from '../../plugins/remove/remove-plugin.ts';
import { createUpdatePluginCommand } from '../../plugins/update/update-plugin-command.ts';
import { createGeneratePluginRegistriesCommand } from '../plugins/generate-plugin-registries-command.ts';
import {
  createContributionRegistryGenerator,
  ReplaceSetTypeCheckError,
} from '../replace-set/mod.ts';
import { DEFAULT_APP_FRONTEND_TARGET_DIR } from './mod.ts';
import { DEFAULT_DEVTOOLS_TARGET_DIR } from '../devtools/mod.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();

const FIXTURE_ROOT = resolve(
  dirname(fromFileUrl(import.meta.url)),
  '../../../../../tests/fixtures/plugin-scaffolder',
);

async function writeLifecycleProject(projectRoot: string): Promise<void> {
  await Deno.writeTextFile(
    join(projectRoot, 'appsettings.json'),
    `${
      JSON.stringify(
        {
          NetScript: {
            Name: 'lifecycle-app',
            Services: {},
            Plugins: {},
            BackgroundProcessors: {},
          },
        },
        null,
        2,
      )
    }\n`,
  );
  await Deno.writeTextFile(
    join(projectRoot, 'deno.json'),
    `${JSON.stringify({ workspace: [] }, null, 2)}\n`,
  );
  await Deno.writeTextFile(
    join(projectRoot, 'netscript.config.ts'),
    'export default { plugins: [] };\n',
  );
}

async function writeThirdPartyFrontendPackage(
  packageRoot: string,
  options: {
    readonly packageName: string;
    readonly pluginKind: string;
    readonly viewSource: string;
    readonly routeId: string;
    readonly includeDevtools?: boolean;
  },
): Promise<void> {
  await Deno.mkdir(packageRoot, { recursive: true });
  const manifest = JSON.parse(await Deno.readTextFile(join(FIXTURE_ROOT, 'scaffold.plugin.json')));
  delete manifest.postScripts;
  manifest.name = options.packageName;
  if (manifest.provider) manifest.provider.kind = options.pluginKind;
  manifest.frontend = { export: './frontend', framework: 'fresh' };
  await Deno.writeTextFile(
    join(packageRoot, 'scaffold.plugin.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await Deno.writeTextFile(
    join(packageRoot, 'scaffold.ts'),
    `const index = Deno.args.indexOf('--context-json');
const ctx = JSON.parse(Deno.args[index + 1]);
const name = ctx.options.pluginName;
const created = ['plugins/' + name + '/plugin.ts'];
if (!ctx.dryRun) {
  await Deno.mkdir(ctx.workspaceRoot + '/plugins/' + name, { recursive: true });
  await Deno.writeTextFile(ctx.workspaceRoot + '/plugins/' + name + '/plugin.ts', 'export const plugin = { name: "' + name + '" };\\n');
}
console.log(JSON.stringify({ status: ctx.dryRun ? 'planned' : 'applied', createdFiles: created, modifiedFiles: [], databaseMigrationsAdded: false }));
`,
  );
  await Deno.writeTextFile(join(packageRoot, 'view.ts'), options.viewSource);
  const envelopes = [
    `{
      contract: { family: 'app', major: 1 },
      pluginKind: ${JSON.stringify(options.pluginKind)},
      contributions: [
        {
          kind: 'route',
          id: ${JSON.stringify(options.routeId)},
          apiMajor: 1,
          title: 'Overview',
          routePattern: '/overview',
          loaderExport: './view',
        },
      ],
    }`,
  ];
  if (options.includeDevtools) {
    envelopes.push(`{
      contract: { family: 'devtools', major: 1 },
      pluginKind: ${JSON.stringify(options.pluginKind)},
      contributions: [
        {
          kind: 'panel',
          id: 'inspect',
          apiMajor: 1,
          title: 'Inspect',
          zone: 'plugin.detail/v1',
          viewExport: './view',
        },
      ],
    }`);
  }
  await Deno.writeTextFile(
    join(packageRoot, 'frontend.ts'),
    `export default [${envelopes.join(',\n')}];\n`,
  );
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    `${
      JSON.stringify(
        {
          name: options.packageName,
          version: '1.0.0',
          exports: {
            './scaffold': './scaffold.ts',
            './frontend': './frontend.ts',
            './view': './view.ts',
          },
        },
        null,
        2,
      )
    }\n`,
  );
}

function makeInstallDependencies(
  fs: DenoFileSystem,
  process: DenoProcess,
): InstallPluginDependencies {
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  return {
    fs,
    scaffolder,
    formatter: new DenoGeneratedSourceFormatter(process),
    templateAdapter,
    registry: new PluginKindRegistry(),
    registryScaffolder: new PluginRegistryScaffolder(scaffolder),
    workspaceMutator: new PluginWorkspaceMutator(fs),
    processRunner: process,
    generateFrontendRegistries: createContributionRegistryGenerator({ fs, process }),
    regenerateHelpers: () => Promise.resolve([]),
  };
}

Deno.test('frontend #930 lifecycle: type-broken contribution fails install with real diagnostic and leaves prior set intact', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-fe-broken-install-' });
  const projectRoot = join(root, 'project');
  const goodPkg = join(root, 'pkg-good');
  const brokenPkg = join(root, 'pkg-broken');
  await Deno.mkdir(projectRoot, { recursive: true });
  try {
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(goodPkg, {
      packageName: '@acme/plugin-good',
      pluginKind: 'good',
      routeId: 'good-home',
      viewSource: 'export const goodValue: number = 42;\n',
    });
    await writeThirdPartyFrontendPackage(brokenPkg, {
      packageName: '@acme/plugin-broken',
      pluginKind: 'broken',
      routeId: 'broken-home',
      viewSource: 'export const brokenValue: number = "not-a-number";\n',
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const deps = makeInstallDependencies(fs, process);

    await installPlugin({
      kind: 'good',
      pluginName: 'good',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: goodPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const v1Registry = await Deno.readTextFile(join(appDir, 'frontend.registry.ts'));
    assertStringIncludes(v1Registry, 'good-home');

    const err = await assertRejects(
      () =>
        installPlugin({
          kind: 'broken',
          pluginName: 'broken',
          serviceReferences: [],
          pluginReferences: [],
          noDb: true,
          includeSamples: false,
          skipConfirmation: true,
          localPath: brokenPkg,
          projectRoot,
          overwrite: false,
        }, deps),
      ReplaceSetTypeCheckError,
    );
    assertStringIncludes(err.diagnostic, 'TS2322');
    assertStringIncludes(err.diagnostic, 'view.ts');
    assertEquals(await Deno.readTextFile(join(appDir, 'frontend.registry.ts')), v1Registry);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('frontend #930 lifecycle: install, generate plugins, update, and remove regenerate cleanly with zero dangling imports', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-fe-lifecycle-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-alpha');
  await Deno.mkdir(projectRoot, { recursive: true });
  try {
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(pkgRoot, {
      packageName: '@netscript/plugin-workers',
      pluginKind: 'workers',
      routeId: 'alpha-v1',
      viewSource: 'export const version = 1;\n',
      includeDevtools: true,
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const generateFrontendRegistries = createContributionRegistryGenerator({ fs, process });
    const installDeps = makeInstallDependencies(fs, process);

    // 1. plugin install -> emits both app and devtools replace-sets
    await installPlugin({
      kind: 'workers',
      pluginName: 'workers',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: pkgRoot,
      projectRoot,
      overwrite: false,
    }, installDeps);

    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const dtDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    assertStringIncludes(await Deno.readTextFile(join(appDir, 'frontend.registry.ts')), 'alpha-v1');
    assertStringIncludes(await Deno.readTextFile(join(dtDir, 'devtools.registry.ts')), 'inspect');

    // 2. generate plugins on unchanged inputs reports unchanged
    const lines: string[] = [];
    const registryDeps = {
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      generate: () => Promise.resolve([]),
      generateFrontendRegistries,
      walker: new FilesystemWalker(),
      extractor: createContributionExtractor(),
      emitter: new RegistryEmitter(),
      fs,
      print: (line: string) => lines.push(line),
    };
    const genCmd = createGeneratePluginRegistriesCommand(registryDeps);
    await genCmd.parse(['--project-root', projectRoot]);
    assertEquals(
      lines.some((line) => line.includes('Frontend contribution registry unchanged')),
      true,
    );
    assertEquals(
      lines.some((line) => line.includes('DevTools contribution registry unchanged')),
      true,
    );

    // 3. plugin update after mutating package source -> regenerates v2 via update command
    await writeThirdPartyFrontendPackage(pkgRoot, {
      packageName: '@netscript/plugin-workers',
      pluginKind: 'workers',
      routeId: 'alpha-v2',
      viewSource: 'export const version = 2;\n',
      includeDevtools: true,
    });
    const resolvedLocal = await resolveLocalPluginDescriptor(pkgRoot, new PluginKindRegistry(), fs);
    const realPkgRoot = await Deno.realPath(pkgRoot);
    let updateRegenCalls = 0;
    const updateCmd = createUpdatePluginCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      installPluginDependencies: {
        ...installDeps,
        pluginValidator: {
          validate: () => Promise.resolve({ ok: true, descriptor: resolvedLocal.descriptor }),
        },
        processRunner: {
          exec: async (cmd, args, options) => {
            if (args.some((arg) => arg.endsWith('/scaffold'))) {
              return {
                code: 0,
                stdout: JSON.stringify({
                  status: 'applied',
                  createdFiles: [],
                  modifiedFiles: [],
                  databaseMigrationsAdded: false,
                }),
                stderr: '',
              };
            }
            return await process.exec(cmd, args, options);
          },
        },
        generateFrontendRegistries: undefined,
      },
      registryDependencies: {
        ...registryDeps,
        generateFrontendRegistries: async (input) => {
          updateRegenCalls += 1;
          const manifestPath = join(input.projectRoot, 'plugins/workers/scaffold.plugin.json');
          const installed = JSON.parse(await Deno.readTextFile(manifestPath));
          installed.netscriptInstall.installation.source = realPkgRoot;
          await Deno.writeTextFile(manifestPath, `${JSON.stringify(installed, null, 2)}\n`);
          return await generateFrontendRegistries(input);
        },
      },
      projectStage: new DenoProjectStage(),
      print: () => undefined,
    });
    await updateCmd.parse(['workers', '--project-root', projectRoot]);
    assertEquals(updateRegenCalls, 1);
    assertStringIncludes(await Deno.readTextFile(join(appDir, 'frontend.registry.ts')), 'alpha-v2');

    // Type-broken contribution fails `generate plugins` with ConfigError containing real diagnostic
    await Deno.writeTextFile(join(pkgRoot, 'view.ts'), 'export const bad: number = "oops";\n');
    const genErr = await assertRejects(
      () => genCmd.parse(['--project-root', projectRoot]),
      ConfigError,
    );
    assertStringIncludes(genErr.message, 'TS2322');
    await Deno.writeTextFile(join(pkgRoot, 'view.ts'), 'export const version = 2;\n');

    // 4. plugin remove -> regenerates deterministic empty replace-sets with zero dangling imports
    await removePlugin(
      { pluginName: 'workers', projectRoot, skipDispatch: true },
      {
        fs,
        workspaceMutator: new PluginWorkspaceMutator(fs),
        dispatchPort: { dispatch: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }) },
        processRunner: process,
        formatter: new DenoGeneratedSourceFormatter(process),
        generateFrontendRegistries,
      },
    );

    const appCheck = await Deno.readTextFile(join(appDir, 'frontend.check.ts'));
    const dtCheck = await Deno.readTextFile(join(dtDir, 'devtools.check.ts'));
    assertEquals(appCheck.includes('pkg-alpha'), false);
    assertEquals(dtCheck.includes('pkg-alpha'), false);

    for (
      const checkPath of [
        join(appDir, 'frontend.check.ts'),
        join(dtDir, 'devtools.check.ts'),
      ]
    ) {
      const check = await process.exec(
        Deno.execPath(),
        ['check', '--unstable-kv', '--no-lock', checkPath],
        { cwd: projectRoot },
      );
      assertEquals(check.code, 0, check.stderr);
    }
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
