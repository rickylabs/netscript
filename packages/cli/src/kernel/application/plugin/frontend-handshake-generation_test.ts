import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DenoProcess } from '../../adapters/runtime/process/deno-process.ts';
import { DenoFileSystem } from '../../adapters/runtime/file-system/deno-file-system.ts';
import { probeFrontendHandshakes } from '../../adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from '../../adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { ContainedFrontendHandshakeCacheStore } from '../../adapters/config/plugin-manifest/frontend-handshake-cache-store.ts';
import { readInstalledInstallerManifests } from '../../adapters/plugin/installed-plugin-declarations.ts';
import {
  type FrontendHandshakeDependencies,
  FrontendHandshakeGenerationError,
  inspectFrontendHandshakes,
  prepareFrontendHandshakes,
} from './frontend-handshake-sync.ts';
import { FRONTEND_HANDSHAKE_CACHE_PATH } from './frontend-handshake.ts';

const VALID = "export default [{ contract: { family: 'app', major: 1 } }];\n";

/** The production adapters, wired as the CLI composition root wires them. */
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

interface Project {
  readonly root: string;
  /** Real root of the locally installed `@acme/plugin-crons` package. */
  readonly packageRoot: string;
}

/** A project with one local package; no consumer lock and no project import map entry. */
async function withProject(run: (project: Project) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(
    await Deno.makeTempDir({ prefix: 'netscript-frontend-generation-' }),
  );
  try {
    const packageRoot = join(root, 'vendor', 'crons');
    await Deno.mkdir(packageRoot, { recursive: true });
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), VALID);
    await Deno.writeTextFile(
      join(packageRoot, 'deno.json'),
      JSON.stringify({ exports: { './frontend': './frontend.ts' } }),
    );
    await Deno.writeTextFile(join(root, 'deno.json'), '{}\n');
    await run({ root, packageRoot });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function install(
  directory: string,
  installationId: string,
  source: string | undefined,
  manifest: Record<string, unknown> = {},
): Promise<void> {
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    join(directory, 'scaffold.plugin.json'),
    JSON.stringify({
      schemaVersion: 1,
      name: '@acme/plugin-crons',
      frontend: { export: './frontend', framework: 'fresh' },
      ...manifest,
      ...(source === undefined ? {} : {
        netscriptInstall: {
          installation: {
            installationId,
            mountId: installationId,
            packageName: '@acme/plugin-crons',
            version: '1.0.0',
            source,
          },
        },
      }),
    }),
  );
}

Deno.test('a first generation without a consumer lock publishes the cache', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const dependencies = productionDependencies();
    const prepared = await prepareFrontendHandshakes(root, dependencies);
    assertEquals((await prepared.commit(false)).outcome, 'written');
    assertEquals(JSON.parse(await Deno.readTextFile(join(root, FRONTEND_HANDSHAKE_CACHE_PATH))), {
      schemaVersion: 1,
      plugins: {
        crons: {
          packageName: '@acme/plugin-crons',
          export: './frontend',
          framework: 'fresh',
          handshakes: [{ family: 'app', major: 1 }],
        },
      },
    });
    assertEquals(await inspectFrontendHandshakes(root, dependencies), [{
      kind: 'current',
      installationId: 'crons',
      packageName: '@acme/plugin-crons',
      handshakes: [{ family: 'app', major: 1 }],
    }]);
  });
});

Deno.test('an unparsable installed manifest is a named generation failure', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    await Deno.mkdir(join(root, 'plugins', 'broken'), { recursive: true });
    await Deno.writeTextFile(join(root, 'plugins', 'broken', 'scaffold.plugin.json'), '{ "name": ');
    const error = await assertRejects(
      () => prepareFrontendHandshakes(root, productionDependencies()),
      FrontendHandshakeGenerationError,
    );
    assertStringIncludes(error.message, join(root, 'plugins', 'broken', 'scaffold.plugin.json'));
    assertStringIncludes(error.message, 'installation "broken"');
    assertEquals(error.message.includes('netscript generate plugins'), false);
  });
});

Deno.test('a duplicate installation name across install roots is rejected', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await install(join(root, 'crons'), 'crons', packageRoot);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const error = await assertRejects(
      () => prepareFrontendHandshakes(root, productionDependencies()),
      FrontendHandshakeGenerationError,
    );
    assertEquals(error.failures.length, 2);
    assertStringIncludes(error.message, 'shares its installation or mount id');
    assertEquals(
      await Deno.lstat(join(root, FRONTEND_HANDSHAKE_CACHE_PATH)).then(() => true, () => false),
      false,
    );
  });
});

Deno.test('a local export resolving through a symlink outside the package root is rejected', async () => {
  await withProject(async ({ root, packageRoot }) => {
    const outside = join(root, 'outside.ts');
    await Deno.writeTextFile(outside, VALID);
    await Deno.remove(join(packageRoot, 'frontend.ts'));
    await Deno.symlink(outside, join(packageRoot, 'frontend.ts'));
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const error = await assertRejects(
      () => prepareFrontendHandshakes(root, productionDependencies()),
      FrontendHandshakeGenerationError,
    );
    assertStringIncludes(error.message, 'outside the installed package root');
  });
});

Deno.test('a frontend pointer without an installation record asks for a reinstall', async () => {
  await withProject(async ({ root }) => {
    await install(join(root, 'plugins', 'crons'), 'crons', undefined);
    const error = await assertRejects(
      () => prepareFrontendHandshakes(root, productionDependencies()),
      FrontendHandshakeGenerationError,
    );
    assertStringIncludes(
      error.message,
      'reinstall to record the installation (`netscript plugin install --name crons …`)',
    );
  });
});
