import { assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { DenoFileSystem } from '../../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../../kernel/adapters/runtime/process/deno-process.ts';
import { DenoGeneratedSourceFormatter } from '../../../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import { Scaffolder } from '../../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../../kernel/adapters/scaffold/template-adapter.ts';
import { PluginRegistryScaffolder } from '../../../../../kernel/adapters/plugin/registry-scaffolder.ts';
import { PluginWorkspaceMutator } from '../../../../../kernel/adapters/plugin/workspace-mutator.ts';
import { readInstalledInstallerManifests } from '../../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import { probeFrontendHandshakes } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { ContainedFrontendHandshakeCacheStore } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-cache-store.ts';
import { PluginKindRegistry } from '../../../../../kernel/application/registries/plugin-kind-registry.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../../kernel/application/registries/template-registry.ts';
import {
  type FrontendHandshakeDependencies,
  inspectFrontendHandshakes,
  prepareFrontendHandshakes,
} from '../../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { FRONTEND_HANDSHAKE_CACHE_PATH } from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import { installPlugin } from '../../install/install-plugin.ts';
import { frontendHandshakeCheck } from './frontend-handshake-drift.ts';

// The install flow renders sync templates that need an awaited registry hydration.
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

const FIXTURE_ROOT = resolve(
  dirname(fromFileUrl(import.meta.url)),
  '../../../../../../tests/fixtures/plugin-scaffolder',
);
const FRONTEND_MODULE = "export default [{ contract: { family: 'app', major: 1 } }];\n";

/** A third-party package publishing `./scaffold` and `./frontend` through its own export map. */
async function writeThirdPartyPackage(packageRoot: string): Promise<void> {
  const manifest = JSON.parse(await Deno.readTextFile(join(FIXTURE_ROOT, 'scaffold.plugin.json')));
  delete manifest.postScripts;
  manifest.frontend = { export: './frontend', framework: 'fresh' };
  await Deno.writeTextFile(
    join(packageRoot, 'scaffold.plugin.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await Deno.copyFile(join(FIXTURE_ROOT, 'scaffold.ts'), join(packageRoot, 'scaffold.ts'));
  await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), FRONTEND_MODULE);
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    `${
      JSON.stringify(
        {
          name: '@acme/plugin-fixture',
          version: '1.0.0',
          exports: { './scaffold': './scaffold.ts', './frontend': './frontend.ts' },
        },
        null,
        2,
      )
    }\n`,
  );
}

async function writeProject(projectRoot: string): Promise<void> {
  await Deno.writeTextFile(
    join(projectRoot, 'appsettings.json'),
    `${
      JSON.stringify(
        {
          NetScript: { Name: 'alpha-app', Services: {}, Plugins: {}, BackgroundProcessors: {} },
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
}

function productionDependencies(): FrontendHandshakeDependencies {
  const fs = new DenoFileSystem();
  const process = new DenoProcess();
  return {
    cache: new ContainedFrontendHandshakeCacheStore(),
    readInstalledManifests: (projectRoot) => readInstalledInstallerManifests(projectRoot, fs),
    resolveModule: resolveInstalledFrontendModule,
    probe: (projectRoot, target, resolution) =>
      probeFrontendHandshakes(projectRoot, target, process, {
        resolution,
        denoCommand: Deno.execPath(),
        timeoutMs: 30_000,
      }),
  };
}

Deno.test('a normally installed third-party frontend package generates and stays current in doctor', async () => {
  const projectRoot = await Deno.makeTempDir({ prefix: 'netscript-frontend-install-' });
  const packageRoot = await Deno.makeTempDir({ prefix: 'netscript-frontend-package-' });
  try {
    await writeThirdPartyPackage(packageRoot);
    await writeProject(projectRoot);
    const fs = new DenoFileSystem();
    const templateAdapter = new StringTemplateAdapter(fs);
    const scaffolder = new Scaffolder(templateAdapter, fs);

    await installPlugin({
      kind: 'fixture',
      pluginName: 'fixture',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      skipConfirmation: true,
      localPath: packageRoot,
      projectRoot,
      overwrite: false,
    }, {
      fs,
      scaffolder,
      formatter: new DenoGeneratedSourceFormatter(new DenoProcess()),
      templateAdapter,
      registry: new PluginKindRegistry(),
      registryScaffolder: new PluginRegistryScaffolder(scaffolder),
      workspaceMutator: new PluginWorkspaceMutator(fs),
      processRunner: new DenoProcess(),
      regenerateHelpers: () => Promise.resolve([]),
    });

    const installed = JSON.parse(
      await Deno.readTextFile(join(projectRoot, 'plugins/fixture/scaffold.plugin.json')),
    );
    assertEquals(installed.netscriptInstall.installation, {
      installationId: 'fixture',
      mountId: 'fixture',
      packageName: '@acme/plugin-fixture',
      version: '1.0.0',
      source: await Deno.realPath(packageRoot),
    });
    const projectImports = JSON.parse(await Deno.readTextFile(join(projectRoot, 'deno.json')))
      .imports ?? {};
    assertEquals(
      Object.keys(projectImports).filter((key) => key.startsWith('@acme/plugin-fixture')),
      [],
    );

    const dependencies = productionDependencies();
    const prepared = await prepareFrontendHandshakes(projectRoot, dependencies);
    assertEquals((await prepared.commit(false)).outcome, 'written');
    const cache = JSON.parse(
      await Deno.readTextFile(join(projectRoot, FRONTEND_HANDSHAKE_CACHE_PATH)),
    );
    assertEquals(cache.plugins, {
      fixture: {
        packageName: '@acme/plugin-fixture',
        export: './frontend',
        framework: 'fresh',
        handshakes: [{ family: 'app', major: 1 }],
      },
    });

    const findings = await inspectFrontendHandshakes(projectRoot, dependencies);
    assertEquals(
      findings.map(frontendHandshakeCheck).map((check) => [check.id, check.status]),
      [['frontend-handshake:fixture', 'healthy']],
    );
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
    await Deno.remove(packageRoot, { recursive: true });
  }
});
