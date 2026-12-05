import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DenoProcess } from '../../adapters/runtime/process/deno-process.ts';
import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import {
  probeFrontendHandshakes,
  resolveFrontendModuleFromProject,
} from '../../adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { ContainedFrontendHandshakeCacheStore } from '../../adapters/config/plugin-manifest/frontend-handshake-cache-store.ts';
import { readInstalledInstallerManifests } from '../../adapters/plugin/installed-plugin-declarations.ts';
import {
  type FrontendHandshakeDependencies,
  FrontendHandshakeGenerationError,
  inspectFrontendHandshakes,
  prepareFrontendHandshakes,
} from './frontend-handshake-sync.ts';
import { FRONTEND_HANDSHAKE_CACHE_PATH } from './frontend-handshake.ts';

/** The production adapters, wired as the CLI composition root wires them. */
function productionDependencies(): FrontendHandshakeDependencies {
  const fs = new DenoFileSystem();
  const process = new DenoProcess();
  return {
    cache: new ContainedFrontendHandshakeCacheStore(),
    readInstalledManifests: (projectRoot) => readInstalledInstallerManifests(projectRoot, fs),
    resolveModule: resolveFrontendModuleFromProject,
    probe: (projectRoot, target, resolution) =>
      probeFrontendHandshakes(projectRoot, target, process, {
        resolution,
        denoCommand: Deno.execPath(),
        timeoutMs: 30_000,
      }),
  };
}

async function withProject(
  manifests: Readonly<Record<string, string>>,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-frontend-generation-' });
  try {
    await Deno.mkdir(join(root, 'plugins', 'crons'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'plugins', 'crons', 'frontend.ts'),
      "export default [{ contract: { family: 'app', major: 1 } }];\n",
    );
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ imports: { '@acme/plugin-crons/frontend': './plugins/crons/frontend.ts' } }),
    );
    for (const [installation, text] of Object.entries(manifests)) {
      await Deno.mkdir(join(root, 'plugins', installation), { recursive: true });
      await Deno.writeTextFile(join(root, 'plugins', installation, 'scaffold.plugin.json'), text);
    }
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const CRONS = JSON.stringify({
  schemaVersion: 1,
  name: '@acme/plugin-crons',
  frontend: { export: './frontend', framework: 'fresh' },
});

Deno.test('a first generation without a consumer lock publishes the cache', async () => {
  await withProject({ crons: CRONS }, async (root) => {
    const dependencies = productionDependencies();
    const prepared = await prepareFrontendHandshakes(root, dependencies);
    assertEquals((await prepared.commit(false)).outcome, 'written');
    assertEquals(JSON.parse(await Deno.readTextFile(join(root, FRONTEND_HANDSHAKE_CACHE_PATH))), {
      schemaVersion: 1,
      plugins: {
        '@acme/plugin-crons': {
          export: './frontend',
          framework: 'fresh',
          handshakes: [{ family: 'app', major: 1 }],
        },
      },
    });
    assertEquals(await inspectFrontendHandshakes(root, dependencies), [{
      kind: 'current',
      pluginName: '@acme/plugin-crons',
      handshakes: [{ family: 'app', major: 1 }],
    }]);
  });
});

Deno.test('an unparsable installed manifest is a named generation failure', async () => {
  await withProject({ crons: CRONS, broken: '{ "name": ' }, async (root) => {
    const error = await assertRejects(
      () => prepareFrontendHandshakes(root, productionDependencies()),
      FrontendHandshakeGenerationError,
    );
    assertStringIncludes(error.message, join(root, 'plugins', 'broken', 'scaffold.plugin.json'));
    assertStringIncludes(error.message, 'installation "broken"');
    assertEquals(error.message.includes('netscript generate plugins'), false);
  });
});
