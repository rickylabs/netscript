import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join, relative } from '@std/path';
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

/** A frontend module importing a published JSR package, as real contribution modules do. */
const WITH_JSR_DEPENDENCY = `import { basename } from 'jsr:@std/path@1';
export default [{ contract: { family: basename('/contributions/app'), major: 1 } }];
`;

/** A consumer lock whose recorded `@std/path@1.1.6` integrity does not match the registry. */
const TAMPERED_LOCK = `${
  JSON.stringify(
    {
      version: '5',
      specifiers: { 'jsr:@std/path@1': '1.1.6' },
      jsr: { '@std/path@1.1.6': { integrity: '0'.repeat(64) } },
    },
    null,
    2,
  )
}\n`;

async function lockIntegrity(path: string): Promise<string | undefined> {
  const lock = JSON.parse(await Deno.readTextFile(path));
  return lock.jsr?.['@std/path@1.1.6']?.integrity;
}

Deno.test('a frontend module with a JSR dependency stays current in doctor after generation', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), WITH_JSR_DEPENDENCY);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const dependencies = productionDependencies();
    assertEquals(
      (await (await prepareFrontendHandshakes(root, dependencies)).commit(false)).outcome,
      'written',
    );
    assertEquals(await inspectFrontendHandshakes(root, dependencies), [{
      kind: 'current',
      installationId: 'crons',
      packageName: '@acme/plugin-crons',
      handshakes: [{ family: 'app', major: 1 }],
    }]);
  });
});

Deno.test('doctor enforces consumer lock integrity for a frontend dependency and leaves the lock alone', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), WITH_JSR_DEPENDENCY);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const dependencies = productionDependencies();
    await (await prepareFrontendHandshakes(root, dependencies)).commit(false);
    const consumerLock = join(root, 'deno.lock');
    await Deno.writeTextFile(consumerLock, TAMPERED_LOCK);
    const before = await Deno.readTextFile(consumerLock);
    const findings = await inspectFrontendHandshakes(root, dependencies);
    assertEquals(findings.map((finding) => finding.kind), ['probe-failed']);
    const [finding] = findings;
    const message = finding?.kind === 'probe-failed' ? finding.message : '';
    assertStringIncludes(message, 'Integrity check failed for package');
    assertStringIncludes(message, 'Package: @std/path@1.1.6');
    assertEquals(message.includes('\x1b['), false);
    assertEquals(await Deno.readTextFile(consumerLock), before);
    assertEquals(await lockIntegrity(consumerLock), '0'.repeat(64));
  });
});

async function generationError(root: string): Promise<string> {
  const error = await assertRejects(
    () => prepareFrontendHandshakes(root, productionDependencies()),
    FrontendHandshakeGenerationError,
  );
  return error.message;
}

Deno.test('a symlinked consumer lock fails generation instead of being ignored', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), WITH_JSR_DEPENDENCY);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    await Deno.writeTextFile(join(root, 'tampered.lock'), TAMPERED_LOCK);
    await Deno.symlink(join(root, 'tampered.lock'), join(root, 'deno.lock'));
    assertStringIncludes(
      await generationError(root),
      'The consumer lock cannot be read: Linked paths cannot prove generated ownership.',
    );
  });
});

Deno.test('a deno.jsonc project has its consumer lock integrity enforced', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), WITH_JSR_DEPENDENCY);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    await Deno.remove(join(root, 'deno.json'));
    await Deno.writeTextFile(join(root, 'deno.jsonc'), '// consumer project\n{}\n');
    await Deno.writeTextFile(join(root, 'deno.lock'), TAMPERED_LOCK);
    assertStringIncludes(await generationError(root), 'Integrity check failed for package');
  });
});

Deno.test('an invalid consumer lock configuration fails generation', async () => {
  for (const config of ['{ "lock": 5 }', '{ "lock": ', '[]']) {
    await withProject(async ({ root, packageRoot }) => {
      await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
      await Deno.writeTextFile(join(root, 'deno.json'), config);
      assertStringIncludes(await generationError(root), 'The consumer lock cannot be read:');
    });
  }
});

async function writeVendoringConfig(packageRoot: string): Promise<void> {
  await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), WITH_JSR_DEPENDENCY);
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    JSON.stringify({ vendor: true, exports: { './frontend': './frontend.ts' } }),
  );
}

Deno.test('a local "vendor": true config does not make generation or doctor write a vendor directory', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await writeVendoringConfig(packageRoot);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const dependencies = productionDependencies();
    await (await prepareFrontendHandshakes(root, dependencies)).commit(false);
    assertEquals((await inspectFrontendHandshakes(root, dependencies))[0]?.kind, 'current');
    assertEquals(
      await Deno.lstat(join(packageRoot, 'vendor')).then(() => true, () => false),
      false,
    );
  });
});

Deno.test('generation never writes through a symlinked vendor directory', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await writeVendoringConfig(packageRoot);
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    const outside = join(root, 'outside-vendor');
    await Deno.mkdir(outside);
    await Deno.symlink(outside, join(packageRoot, 'vendor'));
    await prepareFrontendHandshakes(root, productionDependencies());
    assertEquals(await Array.fromAsync(Deno.readDir(outside)), []);
  });
});

Deno.test('a relative project root does not report a configured plugin as a duplicate', async () => {
  await withProject(async ({ root, packageRoot }) => {
    await install(join(root, 'plugins', 'crons'), 'crons', packageRoot);
    await Deno.writeTextFile(
      join(root, 'netscript.config.ts'),
      "export default { plugins: ['./plugins/crons/mod.ts'] };\n",
    );
    const manifests = await readInstalledInstallerManifests(
      relative(Deno.cwd(), root),
      new DenoFileSystem(),
    );
    assertEquals(manifests.map((manifest) => manifest.path), [
      join(root, 'plugins', 'crons', 'scaffold.plugin.json'),
    ]);
  });
});
