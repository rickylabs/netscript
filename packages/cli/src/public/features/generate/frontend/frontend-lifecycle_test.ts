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
import { PluginScaffolder } from '../../../../kernel/adapters/plugin/scaffolder.ts';
import { PluginWorkspaceMutator } from '../../../../kernel/adapters/plugin/workspace-mutator.ts';
import { createContributionExtractor } from '../../../../kernel/adapters/plugin/contribution-extractor.ts';
import { readInstalledInstallerManifests } from '../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import { ContainedFrontendHandshakeCacheStore } from '../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-cache-store.ts';
import { probeFrontendModule } from '../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from '../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { prepareFrontendHandshakes } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { PluginKindRegistry } from '../../../../kernel/application/registries/plugin-kind-registry.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../kernel/application/registries/template-registry.ts';
import { ConfigError, IoError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import { installLocalPlugin } from '../../../../local/features/plugins/install/install-local-plugin.ts';
import {
  installPlugin,
  type InstallPluginDependencies,
  resolveLocalPluginDescriptor,
} from '../../plugins/install/install-plugin.ts';
import { createPluginInstallCommand } from '../../plugins/install/install-plugin-command.ts';
import { removePlugin } from '../../plugins/remove/remove-plugin.ts';
import { createUpdatePluginCommand } from '../../plugins/update/update-plugin-command.ts';
import { createGeneratePluginRegistriesCommand } from '../plugins/generate-plugin-registries-command.ts';
import {
  createContributionRegistryGenerator,
  type GenerateContributionRegistriesResult,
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
    readonly devtoolsPanelSource?: string;
    readonly devtoolsOrder?: number;
    readonly devtoolsBase?: string;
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
    const panelExport = options.devtoolsPanelSource !== undefined ? './panel' : './view';
    if (options.devtoolsPanelSource !== undefined) {
      await Deno.writeTextFile(join(packageRoot, 'panel.ts'), options.devtoolsPanelSource);
    }
    envelopes.push(`{
      contract: { family: 'devtools', major: 1 },
      pluginKind: ${JSON.stringify(options.pluginKind)},${
      options.devtoolsBase !== undefined
        ? `\n      base: ${JSON.stringify(options.devtoolsBase)},`
        : ''
    }
      contributions: [
        {
          kind: 'panel',
          id: 'inspect',
          apiMajor: 1,
          title: 'Inspect',
          zone: 'plugin.detail/v1',${
      options.devtoolsOrder !== undefined ? `\n          order: ${options.devtoolsOrder},` : ''
    }
          viewExport: ${JSON.stringify(panelExport)},
        },
      ],
    }`);
  }
  await Deno.writeTextFile(
    join(packageRoot, 'frontend.ts'),
    `export default [${envelopes.join(',\n')}];\n`,
  );
  const exportsMap: Record<string, string> = {
    './scaffold': './scaffold.ts',
    './frontend': './frontend.ts',
    './view': './view.ts',
  };
  if (options.devtoolsPanelSource !== undefined) {
    exportsMap['./panel'] = './panel.ts';
  }
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    `${
      JSON.stringify(
        {
          name: options.packageName,
          version: '1.0.0',
          exports: exportsMap,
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

Deno.test('frontend #930 lifecycle: type-broken contribution fails install, rolls back byte-identically, and keeps project healthy for later installs and generate plugins', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-fe-broken-install-' });
  const projectRoot = join(root, 'project');
  const goodPkg = join(root, 'pkg-good');
  const brokenPkg = join(root, 'pkg-broken');
  const healthyPkg = join(root, 'pkg-healthy');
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
    await writeThirdPartyFrontendPackage(healthyPkg, {
      packageName: '@acme/plugin-healthy',
      pluginKind: 'healthy',
      routeId: 'healthy-home',
      viewSource: 'export const healthyValue: number = 7;\n',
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
    const configBefore = await Deno.readTextFile(join(projectRoot, 'netscript.config.ts'));
    const appsettingsBefore = await Deno.readTextFile(join(projectRoot, 'appsettings.json'));
    const denoJsonBefore = await Deno.readTextFile(join(projectRoot, 'deno.json'));
    assertStringIncludes(v1Registry, 'good-home');

    // Public install rollback on broken contribution.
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
    assertEquals(await fs.exists(join(projectRoot, 'plugins/broken')), false);
    assertEquals(await fs.exists(join(projectRoot, 'plugins/broken/scaffold.plugin.json')), false);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'netscript.config.ts')), configBefore);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'appsettings.json')), appsettingsBefore);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'deno.json')), denoJsonBefore);

    // Local contributor install also rolls back byte-identically on emission failure.
    const localErr = await assertRejects(
      () =>
        installLocalPlugin({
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
        }, {
          ...deps,
          pluginScaffolder: new PluginScaffolder(deps.scaffolder, fs, deps.registry!),
        }),
      ReplaceSetTypeCheckError,
    );
    assertStringIncludes(localErr.diagnostic, 'TS2322');
    assertEquals(await fs.exists(join(projectRoot, 'plugins/broken')), false);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'netscript.config.ts')), configBefore);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'appsettings.json')), appsettingsBefore);

    // Following healthy install succeeds without manual cleanup.
    await installPlugin({
      kind: 'healthy',
      pluginName: 'healthy',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: healthyPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    const v2Registry = await Deno.readTextFile(join(appDir, 'frontend.registry.ts'));
    assertStringIncludes(v2Registry, 'good-home');
    assertStringIncludes(v2Registry, 'healthy-home');

    // Following generate plugins also succeeds cleanly.
    const genCmd = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      generate: () => Promise.resolve([]),
      generateFrontendRegistries: deps.generateFrontendRegistries,
      walker: new FilesystemWalker(),
      extractor: createContributionExtractor(),
      emitter: new RegistryEmitter(),
      fs,
      print: () => undefined,
    });
    await genCmd.parse(['--project-root', projectRoot]);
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
    let innerStageEmitCalls = 0;
    let updateRegenCalls = 0;
    let postCommitResult: GenerateContributionRegistriesResult | undefined;
    const sharedProductionEmitter = async (
      input: Parameters<typeof generateFrontendRegistries>[0],
    ): Promise<GenerateContributionRegistriesResult> => {
      if (input.projectRoot !== projectRoot) {
        innerStageEmitCalls += 1;
      } else {
        updateRegenCalls += 1;
      }
      const manifestPath = join(input.projectRoot, 'plugins/workers/scaffold.plugin.json');
      const installed = JSON.parse(await Deno.readTextFile(manifestPath));
      installed.netscriptInstall.installation.source = realPkgRoot;
      await Deno.writeTextFile(manifestPath, `${JSON.stringify(installed, null, 2)}\n`);
      const emitted = await generateFrontendRegistries(input);
      if (input.projectRoot === projectRoot) postCommitResult = emitted;
      return emitted;
    };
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
        // Production wiring: installPluginDependencies carries generateFrontendRegistries.
        generateFrontendRegistries: sharedProductionEmitter,
      },
      registryDependencies: {
        ...registryDeps,
        generateFrontendRegistries: sharedProductionEmitter,
      },
      projectStage: new DenoProjectStage(),
      print: () => undefined,
    });
    await updateCmd.parse(['workers', '--project-root', projectRoot]);
    assertEquals(innerStageEmitCalls, 0);
    assertEquals(updateRegenCalls, 1);
    assertEquals(postCommitResult?.app?.outcome, 'written');
    assertStringIncludes(await Deno.readTextFile(join(appDir, 'frontend.registry.ts')), 'alpha-v2');

    // Post-commit regeneration failure reports that update was already applied and names `netscript generate plugins`.
    await Deno.writeTextFile(join(pkgRoot, 'view.ts'), 'export const bad: number = "broken";\n');
    const updateRegenErr = await assertRejects(
      () => updateCmd.parse(['workers', '--project-root', projectRoot]),
      IoError,
    );
    assertStringIncludes(updateRegenErr.message, 'already applied');
    assertStringIncludes(updateRegenErr.message, 'netscript generate plugins');
    assertStringIncludes(await Deno.readTextFile(join(appDir, 'frontend.registry.ts')), 'alpha-v2');
    await Deno.writeTextFile(join(pkgRoot, 'view.ts'), 'export const version = 2;\n');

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

Deno.test('devtools RFC 0005 policy: broken DevTools contribution never fails plugin install, preserves previous DevTools set, and surfaces diagnostic and emitter warnings', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-dt-policy-' });
  const projectRoot = join(root, 'project');
  const goodPkg = join(root, 'pkg-good-dt');
  const brokenModulePkg = join(root, 'pkg-broken-dt-module');
  const badOrderPkg = join(root, 'pkg-bad-dt-order');
  await Deno.mkdir(projectRoot, { recursive: true });
  try {
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(goodPkg, {
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      routeId: 'alpha-home',
      viewSource: 'export const alpha = 1;\n',
      includeDevtools: true,
      devtoolsBase: '/ignored-custom-base',
    });
    await writeThirdPartyFrontendPackage(brokenModulePkg, {
      packageName: '@acme/plugin-broken-dt',
      pluginKind: 'broken-dt',
      routeId: 'broken-dt-home',
      viewSource: 'export const healthyAppRoute = true;\n',
      includeDevtools: true,
      devtoolsPanelSource: 'export const brokenPanel: number = "not-a-number";\n',
    });
    await writeThirdPartyFrontendPackage(badOrderPkg, {
      packageName: '@acme/plugin-bad-order',
      pluginKind: 'bad-order',
      routeId: 'bad-order-home',
      viewSource: 'export const healthyAppRoute2 = true;\n',
      includeDevtools: true,
      devtoolsOrder: 999,
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const deps = makeInstallDependencies(fs, process);

    // 1. Install healthy plugin declaring ignored DevTools `base` -> surfaces emitter warning.
    const goodInstall = await installPlugin({
      kind: 'alpha',
      pluginName: 'alpha',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: goodPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    assertEquals(
      goodInstall.contributionWarnings?.some((warning) => warning.includes('base')),
      true,
    );

    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const dtDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    const v1DevtoolsRegistry = await Deno.readTextFile(join(dtDir, 'devtools.registry.ts'));
    assertStringIncludes(v1DevtoolsRegistry, 'alpha');

    // Explicit `generate plugins` also surfaces non-fatal emitter warnings on healthy runs.
    const genWarnings: string[] = [];
    const genCmd = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      generate: () => Promise.resolve([]),
      generateFrontendRegistries: deps.generateFrontendRegistries,
      walker: new FilesystemWalker(),
      extractor: createContributionExtractor(),
      emitter: new RegistryEmitter(),
      fs,
      print: (line) => genWarnings.push(line),
    });
    await genCmd.parse(['--project-root', projectRoot]);
    assertEquals(
      genWarnings.some((line) => line.startsWith('Warning:') && line.includes('base')),
      true,
    );

    // 2. Install plugin with broken DevTools panel module via `plugin install` command -> succeeds!
    const installOutput: string[] = [];
    const installCmd = createPluginInstallCommand({
      installPluginDependencies: deps,
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      print: (line) => installOutput.push(line),
    });
    await installCmd.parse([
      'broken-dt',
      '--name',
      'broken-dt',
      '--no-db',
      '--no-samples',
      '--skip-confirmation',
      '--local-path',
      brokenModulePkg,
      '--project-root',
      projectRoot,
    ]);

    // Plugin persisted, healthy `app` sibling emitted, prior DevTools set preserved intact, warning printed!
    assertEquals(
      await fs.exists(join(projectRoot, 'plugins/broken-dt/scaffold.plugin.json')),
      true,
    );
    const appAfterBrokenDt = await Deno.readTextFile(join(appDir, 'frontend.registry.ts'));
    assertStringIncludes(appAfterBrokenDt, 'alpha-home');
    assertStringIncludes(appAfterBrokenDt, 'broken-dt-home');
    assertEquals(await Deno.readTextFile(join(dtDir, 'devtools.registry.ts')), v1DevtoolsRegistry);
    assertEquals(
      installOutput.some((line) =>
        line.startsWith('Warning:') &&
        line.includes('exclude-and-diagnose') &&
        line.includes('panel.ts')
      ),
      true,
    );

    // 3. Explicit `generate plugins` (mode: 'generate') still surfaces the broken DevTools failure as ConfigError.
    const genErr = await assertRejects(
      () => genCmd.parse(['--project-root', projectRoot]),
      ConfigError,
    );
    assertStringIncludes(genErr.message, 'TS2322');
    assertEquals(await Deno.readTextFile(join(dtDir, 'devtools.registry.ts')), v1DevtoolsRegistry);

    // 4. Out-of-range DevTools `order: 999` validation failure also succeeds during `plugin install` with diagnostic warning.
    const badOrderInstall = await installPlugin({
      kind: 'bad-order',
      pluginName: 'bad-order',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: badOrderPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    assertEquals(
      badOrderInstall.contributionWarnings?.some((warning) =>
        warning.includes('exclude-and-diagnose') && warning.includes('bad-order')
      ),
      true,
    );
    assertEquals(await Deno.readTextFile(join(dtDir, 'devtools.registry.ts')), v1DevtoolsRegistry);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('generate plugins probes each installed frontend module once through shared probeFrontendModule', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-single-probe-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-single');
  await Deno.mkdir(projectRoot, { recursive: true });
  try {
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(pkgRoot, {
      packageName: '@acme/plugin-single',
      pluginKind: 'single',
      routeId: 'single-home',
      viewSource: 'export const single = 1;\n',
      includeDevtools: true,
    });

    const fs = new DenoFileSystem();
    const realProcess = new DenoProcess();
    const installDeps = makeInstallDependencies(fs, realProcess);
    await installPlugin({
      kind: 'single',
      pluginName: 'single',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: pkgRoot,
      projectRoot,
      overwrite: false,
    }, installDeps);

    let probeRunCalls = 0;
    const countingProcess: ProcessPort = {
      exec: async (command, args, options) => {
        if (args[0] === 'run') {
          probeRunCalls += 1;
        }
        return await realProcess.exec(command, args, options);
      },
    };

    const handshakeDeps = {
      cache: new ContainedFrontendHandshakeCacheStore(),
      readInstalledManifests: (dir: string) => readInstalledInstallerManifests(dir, fs),
      resolveModule: resolveInstalledFrontendModule,
      probe: (
        dir: string,
        target: Parameters<typeof probeFrontendModule>[1],
        resolution: NonNullable<Parameters<typeof probeFrontendModule>[3]>['resolution'],
      ) => probeFrontendModule(dir, target, countingProcess, { resolution }),
    };

    const genCmd = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      generate: () => Promise.resolve([]),
      prepareFrontendHandshakes: (dir) => prepareFrontendHandshakes(dir, handshakeDeps),
      generateFrontendRegistries: createContributionRegistryGenerator({
        fs,
        process: countingProcess,
      }),
      walker: new FilesystemWalker(),
      extractor: createContributionExtractor(),
      emitter: new RegistryEmitter(),
      fs,
      print: () => undefined,
    });
    await genCmd.parse(['--project-root', projectRoot]);

    assertEquals(probeRunCalls, 1);
    assertEquals(
      await fs.exists(join(projectRoot, '.netscript/generated/frontend.handshake.json')),
      true,
    );
    assertStringIncludes(
      await Deno.readTextFile(
        join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR, 'frontend.registry.ts'),
      ),
      'single-home',
    );
    assertStringIncludes(
      await Deno.readTextFile(
        join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR, 'devtools.registry.ts'),
      ),
      'inspect',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
