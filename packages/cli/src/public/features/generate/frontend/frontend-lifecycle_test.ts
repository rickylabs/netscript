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
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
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
  discoverInstalledFrontendEnvelopes,
  type GenerateContributionRegistriesResult,
  ReplaceSetTypeCheckError,
} from '../replace-set/mod.ts';
import { DEFAULT_APP_FRONTEND_TARGET_DIR } from './mod.ts';
import { DEFAULT_DEVTOOLS_TARGET_DIR, DEVTOOLS_FILENAMES } from '../devtools/mod.ts';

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
    readonly devtoolsMajor?: number;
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
      contract: { family: 'devtools', major: ${options.devtoolsMajor ?? 1} },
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
    await Deno.writeTextFile(join(projectRoot, 'deno.lock'), '{\n  "version": "5"\n}\n');

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const mutatedLockJson = `${
      JSON.stringify(
        {
          version: '5',
          remote: {
            'https://example.invalid/mutated-by-jsr-scaffold.ts':
              '0000000000000000000000000000000000000000000000000000000000000000',
          },
        },
        null,
        2,
      )
    }\n`;
    const lockMutatingProcess: ProcessPort = {
      exec: async (command, args, options) => {
        const result = await process.exec(command, args, options);
        if (
          result.code === 0 &&
          args.some((arg) => arg.includes('pkg-broken') && arg.endsWith('scaffold.ts'))
        ) {
          // Simulate Deno updating projectRoot/deno.lock when executing a JSR scaffold without --no-lock.
          await Deno.writeTextFile(join(projectRoot, 'deno.lock'), mutatedLockJson);
        }
        return result;
      },
    };
    const deps = makeInstallDependencies(fs, process);
    const brokenInstallDeps: InstallPluginDependencies = {
      ...deps,
      processRunner: lockMutatingProcess,
    };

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
    const denoLockBefore = await Deno.readTextFile(join(projectRoot, 'deno.lock'));
    assertStringIncludes(v1Registry, 'good-home');

    // Public install rollback on broken contribution (including deno.lock mutation).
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
        }, brokenInstallDeps),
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
    assertEquals(await Deno.readTextFile(join(projectRoot, 'deno.lock')), denoLockBefore);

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
          ...brokenInstallDeps,
          pluginScaffolder: new PluginScaffolder(deps.scaffolder, fs, deps.registry!),
        }),
      ReplaceSetTypeCheckError,
    );
    assertStringIncludes(localErr.diagnostic, 'TS2322');
    assertEquals(await fs.exists(join(projectRoot, 'plugins/broken')), false);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'netscript.config.ts')), configBefore);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'appsettings.json')), appsettingsBefore);
    assertEquals(await Deno.readTextFile(join(projectRoot, 'deno.lock')), denoLockBefore);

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

Deno.test('devtools RFC 0005 policy: excludes only broken installations into devtools.diagnosis.json, lands valid siblings, and removes departed plugins with zero orphans', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-dt-policy-' });
  const freshProjectRoot = join(root, 'fresh-project');
  const projectRoot = join(root, 'project');
  const alphaPkg = join(root, 'pkg-alpha');
  const betaPkg = join(root, 'pkg-beta');
  const gammaPkg = join(root, 'pkg-gamma');
  const badOrderPkg = join(root, 'pkg-bad-order');
  await Deno.mkdir(freshProjectRoot, { recursive: true });
  await Deno.mkdir(projectRoot, { recursive: true });
  try {
    await writeLifecycleProject(freshProjectRoot);
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(alphaPkg, {
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      routeId: 'alpha-home',
      viewSource: 'export const alpha = 1;\n',
      includeDevtools: true,
      devtoolsBase: '/ignored-custom-base',
    });
    await writeThirdPartyFrontendPackage(betaPkg, {
      packageName: '@acme/plugin-beta',
      pluginKind: 'beta',
      routeId: 'beta-home',
      viewSource: 'export const healthyAppRoute = true;\n',
      includeDevtools: true,
      devtoolsPanelSource: 'export const brokenPanel: number = "not-a-number";\n',
    });
    await writeThirdPartyFrontendPackage(gammaPkg, {
      packageName: '@acme/plugin-gamma',
      pluginKind: 'gamma',
      routeId: 'gamma-home',
      viewSource: 'export const gamma = 3;\n',
      includeDevtools: true,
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

    // 0. Fresh project with NO prior DevTools directory: installing broken beta succeeds, emits
    //    empty valid registry + load-failure diagnosis, and never claims a prior set was preserved.
    const freshInstall = await installPlugin({
      kind: 'beta',
      pluginName: 'beta',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: betaPkg,
      projectRoot: freshProjectRoot,
      overwrite: false,
    }, deps);
    assertEquals(
      freshInstall.contributionWarnings?.some((warning) =>
        warning.includes('beta') &&
        warning.includes('exclude-and-diagnose') &&
        !warning.includes('previous DevTools registry preserved')
      ),
      true,
    );
    const freshDiag = JSON.parse(
      await Deno.readTextFile(
        join(freshProjectRoot, DEFAULT_DEVTOOLS_TARGET_DIR, 'devtools.diagnosis.json'),
      ),
    );
    assertEquals(freshDiag.diagnoses.length, 1);
    assertEquals(freshDiag.diagnoses[0].installationId, 'beta');
    assertEquals(freshDiag.diagnoses[0].diagnosis.state, 'load-failure');
    assertStringIncludes(freshDiag.diagnoses[0].diagnosis.message, 'TS2322');
    assertEquals(
      freshDiag.diagnoses[0].diagnosis.message.includes('.staging/devtools-'),
      false,
    );

    // 1. Install healthy alpha declaring ignored DevTools `base` -> surfaces emitter warning.
    const alphaInstall = await installPlugin({
      kind: 'alpha',
      pluginName: 'alpha',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: alphaPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    assertEquals(
      alphaInstall.contributionWarnings?.some((warning) => warning.includes('base')),
      true,
    );

    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const dtDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    assertStringIncludes(await Deno.readTextFile(join(dtDir, 'devtools.registry.ts')), 'alpha');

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

    // 2. Install beta (type-broken DevTools panel) via `plugin install` command -> succeeds!
    const installOutput: string[] = [];
    const installCmd = createPluginInstallCommand({
      installPluginDependencies: deps,
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      print: (line) => installOutput.push(line),
    });
    await installCmd.parse([
      'beta',
      '--name',
      'beta',
      '--no-db',
      '--no-samples',
      '--skip-confirmation',
      '--local-path',
      betaPkg,
      '--project-root',
      projectRoot,
    ]);

    assertEquals(await fs.exists(join(projectRoot, 'plugins/beta/scaffold.plugin.json')), true);
    const appAfterBeta = await Deno.readTextFile(join(appDir, 'frontend.registry.ts'));
    assertStringIncludes(appAfterBeta, 'alpha-home');
    assertStringIncludes(appAfterBeta, 'beta-home');
    const dtAfterBeta = await Deno.readTextFile(join(dtDir, 'devtools.registry.ts'));
    assertStringIncludes(dtAfterBeta, 'alpha/inspect/v1');
    assertEquals(
      (await Deno.readTextFile(join(dtDir, 'devtools.check.ts'))).includes('pkg-beta'),
      false,
    );
    const diagAfterBeta = JSON.parse(
      await Deno.readTextFile(join(dtDir, 'devtools.diagnosis.json')),
    );
    assertEquals(
      diagAfterBeta.diagnoses.some((entry: {
        installationId: string;
        fullyQualifiedId?: string;
        diagnosis: { state: string; module?: string; message: string };
      }) =>
        entry.installationId === 'beta' &&
        entry.fullyQualifiedId === 'beta/inspect/v1' &&
        entry.diagnosis.state === 'load-failure' &&
        entry.diagnosis.module?.endsWith('panel.ts') === true &&
        entry.diagnosis.message.includes('TS2322')
      ),
      true,
    );
    assertEquals(
      installOutput.some((line) =>
        line.startsWith('Warning:') &&
        line.includes('beta') &&
        line.includes('exclude-and-diagnose') &&
        line.includes('panel.ts') &&
        !line.includes('previous DevTools registry preserved')
      ),
      true,
    );

    // 3. Install healthy gamma while broken beta is still installed -> gamma MUST land in DevTools!
    await installPlugin({
      kind: 'gamma',
      pluginName: 'gamma',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: gammaPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    const dtAfterGamma = await Deno.readTextFile(join(dtDir, 'devtools.registry.ts'));
    assertStringIncludes(dtAfterGamma, 'alpha/inspect/v1');
    assertStringIncludes(dtAfterGamma, 'gamma/inspect/v1');
    const checkAfterGamma = await Deno.readTextFile(join(dtDir, 'devtools.check.ts'));
    assertStringIncludes(checkAfterGamma, 'pkg-alpha');
    assertStringIncludes(checkAfterGamma, 'pkg-gamma');
    assertEquals(checkAfterGamma.includes('pkg-beta'), false);

    // 4. Install bad-order (L6 order: 999) -> alpha & gamma stay active, both beta & bad-order diagnosed.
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
    const diagAfterBadOrder = JSON.parse(
      await Deno.readTextFile(join(dtDir, 'devtools.diagnosis.json')),
    );
    const diagnosedIds = diagAfterBadOrder.diagnoses.map(
      (entry: { installationId: string }) => entry.installationId,
    );
    assertEquals(diagnosedIds.includes('beta'), true);
    assertEquals(diagnosedIds.includes('bad-order'), true);

    // 5. Remove alpha while beta & bad-order remain broken -> alpha is GONE from EVERY DevTools file,
    //    gamma remains active, beta & bad-order remain diagnosed, and devtools.check.ts passes deno check!
    await removePlugin(
      { pluginName: 'alpha', projectRoot, skipDispatch: true },
      {
        fs,
        workspaceMutator: new PluginWorkspaceMutator(fs),
        dispatchPort: { dispatch: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }) },
        processRunner: process,
        formatter: new DenoGeneratedSourceFormatter(process),
        generateFrontendRegistries: deps.generateFrontendRegistries,
      },
    );

    for (const fileName of DEVTOOLS_FILENAMES) {
      const content = await Deno.readTextFile(join(dtDir, fileName));
      assertEquals(
        content.includes('alpha'),
        false,
        `Expected removed plugin "alpha" to be completely absent from ${fileName}, got:\n${content}`,
      );
    }
    const dtAfterRemove = await Deno.readTextFile(join(dtDir, 'devtools.registry.ts'));
    assertStringIncludes(dtAfterRemove, 'gamma/inspect/v1');
    const diagAfterRemove = JSON.parse(
      await Deno.readTextFile(join(dtDir, 'devtools.diagnosis.json')),
    );
    assertEquals(
      diagAfterRemove.diagnoses.some((entry: {
        installationId: string;
        diagnosis: { state: string };
      }) => entry.installationId === 'beta' && entry.diagnosis.state === 'load-failure'),
      true,
    );
    const dtCheckResult = await process.exec(
      Deno.execPath(),
      ['check', '--unstable-kv', '--no-lock', join(dtDir, 'devtools.check.ts')],
      { cwd: projectRoot },
    );
    assertEquals(dtCheckResult.code, 0, dtCheckResult.stderr);

    // 6. Explicit `generate plugins` (mode: 'generate') still surfaces DevTools failure as ConfigError
    //    and leaves the live DevTools replace-set untouched.
    const dtRegistryBeforeGen = await Deno.readTextFile(join(dtDir, 'devtools.registry.ts'));
    await assertRejects(
      () => genCmd.parse(['--project-root', projectRoot]),
      ConfigError,
    );
    assertEquals(await Deno.readTextFile(join(dtDir, 'devtools.registry.ts')), dtRegistryBeforeGen);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('contribution generator recovers stranded .staging/<family>-*.backup with zero remaining pointers and absent targetDir', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-inactive-recovery-' });
  const projectRoot = join(root, 'project');
  const outsideDir = join(root, 'outside');
  const pkgRoot = join(root, 'pkg-alpha');
  await Deno.mkdir(projectRoot, { recursive: true });
  await Deno.mkdir(outsideDir, { recursive: true });
  try {
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(pkgRoot, {
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      routeId: 'alpha-home',
      viewSource: 'export const alpha = 1;\n',
      includeDevtools: true,
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const deps = makeInstallDependencies(fs, process);

    await installPlugin({
      kind: 'alpha',
      pluginName: 'alpha',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: pkgRoot,
      projectRoot,
      overwrite: false,
    }, deps);

    // Remove the only plugin's manifest (zero remaining pointers), then simulate a kill between
    // Rename 1 (target -> .staging/<family>-*.backup) and Rename 2 (staging -> target) for both
    // families so neither live targetDir exists and zero pointers remain.
    await Deno.remove(join(projectRoot, 'plugins/alpha'), { recursive: true });
    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const dtDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    const stagingDir = join(projectRoot, '.netscript/generated/.staging');
    await Deno.mkdir(stagingDir, { recursive: true });
    await Deno.rename(appDir, join(stagingDir, 'app-000000000001-deadbeef.backup'));
    await Deno.mkdir(join(stagingDir, 'app-000000000001-deadbeef'), { recursive: true });
    await Deno.rename(dtDir, join(stagingDir, 'devtools-000000000001-deadbeef.backup'));
    await Deno.mkdir(join(stagingDir, 'devtools-000000000001-deadbeef'), { recursive: true });
    assertEquals(await fs.exists(appDir), false);
    assertEquals(await fs.exists(dtDir), false);

    // Next generator run sees zero pointers and absent targetDirs, yet recovers both families and
    // converges them to valid empty replace-sets with zero staging leftovers.
    const generated = await deps.generateFrontendRegistries!({
      projectRoot,
      dryRun: false,
      mode: 'generate',
    });
    assertEquals(generated.app?.outcome, 'written');
    assertEquals(generated.devtools?.outcome, 'written');
    assertEquals(await fs.exists(stagingDir), false);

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

    // Symlinked backup pointing outside projectRoot is still rejected even when inactive.
    await Deno.remove(appDir, { recursive: true });
    await Deno.mkdir(stagingDir, { recursive: true });
    await Deno.symlink(outsideDir, join(stagingDir, 'app-evil.backup'));
    await assertRejects(
      () =>
        deps.generateFrontendRegistries!({
          projectRoot,
          dryRun: false,
          mode: 'generate',
        }),
      PathContainmentError,
    );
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
    const handshakeProbeBudgets: {
      readonly timeoutMs?: number;
      readonly maxOutputBytes?: number;
    }[] = [];
    const countingProcess: ProcessPort = {
      exec: async (command, args, options) => {
        if (args[0] === 'run') {
          probeRunCalls += 1;
          handshakeProbeBudgets.push({
            timeoutMs: options?.timeoutMs,
            maxOutputBytes: options?.maxOutputBytes,
          });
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
    assertEquals(handshakeProbeBudgets, [{ timeoutMs: 5_000, maxOutputBytes: 1024 * 1024 }]);

    // Direct envelope discovery (without preloadedModules) uses the 15 s / 2 MiB envelope budget.
    const directBudgets: { readonly timeoutMs?: number; readonly maxOutputBytes?: number }[] = [];
    const directProcess: ProcessPort = {
      exec: async (command, args, options) => {
        if (args[0] === 'run') {
          directBudgets.push({
            timeoutMs: options?.timeoutMs,
            maxOutputBytes: options?.maxOutputBytes,
          });
        }
        return await realProcess.exec(command, args, options);
      },
    };
    const discoveredDirect = await discoverInstalledFrontendEnvelopes(projectRoot, {
      fs,
      process: directProcess,
    });
    assertEquals(discoveredDirect.plugins.length, 1);
    assertEquals(directBudgets, [{ timeoutMs: 15_000, maxOutputBytes: 2 * 1024 * 1024 }]);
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

Deno.test('devtools RFC 0005 window-mismatch: devtools/v2 succeeds across install, update, and generate plugins, quarantines in devtools.diagnosis.json, and leaves app registry and sibling plugins unaffected', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-dt-window-mismatch-' });
  const projectRoot = join(root, 'project');
  const alphaPkg = join(root, 'pkg-alpha');
  const workersPkg = join(root, 'pkg-workers-dtv2');
  await Deno.mkdir(projectRoot, { recursive: true });
  try {
    await writeLifecycleProject(projectRoot);
    await writeThirdPartyFrontendPackage(alphaPkg, {
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      routeId: 'alpha-home',
      viewSource: 'export const alpha = 1;\n',
      includeDevtools: true,
    });
    await writeThirdPartyFrontendPackage(workersPkg, {
      packageName: '@netscript/plugin-workers',
      pluginKind: 'workers',
      routeId: 'workers-v1',
      viewSource: 'export const workersVersion = 1;\n',
      includeDevtools: true,
      devtoolsMajor: 2,
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const deps = makeInstallDependencies(fs, process);
    const generateFrontendRegistries = deps.generateFrontendRegistries!;
    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const dtDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);

    const assertExpectedState = async (expectedWorkersRoute: string): Promise<void> => {
      const appRegistry = await Deno.readTextFile(join(appDir, 'frontend.registry.ts'));
      assertStringIncludes(appRegistry, 'alpha-home');
      assertStringIncludes(appRegistry, expectedWorkersRoute);

      const dtRegistry = await Deno.readTextFile(join(dtDir, 'devtools.registry.ts'));
      assertStringIncludes(dtRegistry, 'alpha/inspect/v1');
      assertEquals(dtRegistry.includes('workers/inspect/v1'), false);

      const dtCheck = await Deno.readTextFile(join(dtDir, 'devtools.check.ts'));
      assertStringIncludes(dtCheck, 'pkg-alpha');
      assertEquals(dtCheck.includes('pkg-workers-dtv2'), false);

      const dtDiag = JSON.parse(
        await Deno.readTextFile(join(dtDir, 'devtools.diagnosis.json')),
      );
      assertEquals(
        dtDiag.diagnoses.some((entry: {
          installationId: string;
          mountId: string;
          packageName: string;
          diagnosis: {
            state: string;
            family?: string;
            declaredMajor?: number;
            hostMajors?: readonly number[];
          };
        }) =>
          entry.installationId === 'workers' &&
          entry.mountId === 'workers' &&
          entry.packageName === '@netscript/plugin-workers' &&
          entry.diagnosis.state === 'window-mismatch' &&
          entry.diagnosis.family === 'devtools' &&
          entry.diagnosis.declaredMajor === 2 &&
          Array.isArray(entry.diagnosis.hostMajors) &&
          entry.diagnosis.hostMajors.length === 1 &&
          entry.diagnosis.hostMajors[0] === 1
        ),
        true,
      );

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
    };

    // Seed unaffected sibling plugin `alpha` (app/v1 + devtools/v1).
    await installPlugin({
      kind: 'alpha',
      pluginName: 'alpha',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: alphaPkg,
      projectRoot,
      overwrite: false,
    }, deps);

    // 1. `plugin install` with devtools/v2 succeeds and quarantines only the mismatched DevTools envelope.
    await installPlugin({
      kind: 'workers',
      pluginName: 'workers',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: workersPkg,
      projectRoot,
      overwrite: false,
    }, deps);
    await assertExpectedState('workers-v1');

    // 2. `generate plugins` succeeds with handshake prep + contribution regeneration.
    const handshakeDeps = {
      cache: new ContainedFrontendHandshakeCacheStore(),
      readInstalledManifests: (dir: string) => readInstalledInstallerManifests(dir, fs),
      resolveModule: resolveInstalledFrontendModule,
      probe: (
        dir: string,
        target: Parameters<typeof probeFrontendModule>[1],
        resolution: NonNullable<Parameters<typeof probeFrontendModule>[3]>['resolution'],
      ) => probeFrontendModule(dir, target, process, { resolution }),
    };
    const registryDeps = {
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      generate: () => Promise.resolve([]),
      prepareFrontendHandshakes: (dir: string) => prepareFrontendHandshakes(dir, handshakeDeps),
      generateFrontendRegistries,
      walker: new FilesystemWalker(),
      extractor: createContributionExtractor(),
      emitter: new RegistryEmitter(),
      fs,
      print: () => undefined,
    };
    const genCmd = createGeneratePluginRegistriesCommand(registryDeps);
    await genCmd.parse(['--project-root', projectRoot]);
    await assertExpectedState('workers-v1');

    // 3. `plugin update` succeeds, updates app route to workers-v2, and keeps devtools/v2 quarantined.
    await writeThirdPartyFrontendPackage(workersPkg, {
      packageName: '@netscript/plugin-workers',
      pluginKind: 'workers',
      routeId: 'workers-v2',
      viewSource: 'export const workersVersion = 2;\n',
      includeDevtools: true,
      devtoolsMajor: 2,
    });
    const resolvedLocal = await resolveLocalPluginDescriptor(
      workersPkg,
      new PluginKindRegistry(),
      fs,
    );
    const realWorkersPkg = await Deno.realPath(workersPkg);
    const updateEmitter = async (
      input: Parameters<typeof generateFrontendRegistries>[0],
    ): Promise<GenerateContributionRegistriesResult> => {
      const manifestPath = join(input.projectRoot, 'plugins/workers/scaffold.plugin.json');
      const installed = JSON.parse(await Deno.readTextFile(manifestPath));
      installed.netscriptInstall.installation.source = realWorkersPkg;
      await Deno.writeTextFile(manifestPath, `${JSON.stringify(installed, null, 2)}\n`);
      return await generateFrontendRegistries(input);
    };
    const updateCmd = createUpdatePluginCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      installPluginDependencies: {
        ...deps,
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
        generateFrontendRegistries: updateEmitter,
      },
      registryDependencies: {
        ...registryDeps,
        generateFrontendRegistries: updateEmitter,
      },
      projectStage: new DenoProjectStage(),
      print: () => undefined,
    });
    await updateCmd.parse(['workers', '--project-root', projectRoot]);
    await assertExpectedState('workers-v2');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
