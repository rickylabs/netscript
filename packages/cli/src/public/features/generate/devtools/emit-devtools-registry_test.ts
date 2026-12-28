import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import { ContributionContractError } from '@netscript/devtools-core';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import {
  createContributionRegistryGenerator,
  discoverInstalledFrontendEnvelopes,
  ReplaceSetSwapError,
  ReplaceSetTypeCheckError,
} from '../replace-set/mod.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  DEVTOOLS_FILENAMES,
  DevToolsEmissionError,
  emitDevtoolsRegistry,
} from './mod.ts';

const CLI_DIR = resolve(dirname(fromFileUrl(import.meta.url)), '../../../../..');
const CLI_CONFIG = join(CLI_DIR, 'deno.json');
const EMITTER_MODULE_URL = toFileUrl(resolve(dirname(fromFileUrl(import.meta.url)), 'mod.ts')).href;

interface DevtoolsFixturePluginOptions {
  readonly installationId: string;
  readonly packageName: string;
  readonly pluginKind: string;
  readonly panelId?: string;
  readonly order?: number | string;
  readonly base?: string;
  readonly viewSource?: string;
  readonly includeCss?: boolean;
  readonly includeIsland?: boolean;
  readonly includeProcedure?: boolean;
  readonly exportOverride?: Record<string, string>;
}

async function setupProject(): Promise<{ root: string; projectRoot: string; outsideDir: string }> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-devtools-emit-' });
  const projectRoot = join(root, 'project');
  const outsideDir = join(root, 'outside');
  await Deno.mkdir(projectRoot, { recursive: true });
  await Deno.mkdir(outsideDir, { recursive: true });
  await Deno.writeTextFile(join(projectRoot, 'deno.json'), '{}\n');
  return { root, projectRoot, outsideDir };
}

async function installDevtoolsFixturePlugin(
  root: string,
  projectRoot: string,
  options: DevtoolsFixturePluginOptions,
): Promise<string> {
  const pkgDir = join(root, `pkg-${options.installationId}`);
  await Deno.mkdir(pkgDir, { recursive: true });
  const panelId = options.panelId ?? 'inspector';
  const viewSource = options.viewSource ??
    `export function renderPanel(input: { count: number }): string { return "${options.installationId}:" + input.count; }\n`;
  await Deno.writeTextFile(join(pkgDir, 'panel.ts'), viewSource);
  await Deno.writeTextFile(
    join(pkgDir, 'island.ts'),
    `export const islandName = "${options.installationId}-island";\n`,
  );
  await Deno.writeTextFile(
    join(pkgDir, 'panel.css'),
    `.${options.installationId} { color: red; }\n`,
  );
  await Deno.writeTextFile(
    join(pkgDir, 'proc.ts'),
    `export async function listState(): Promise<readonly string[]> { return ["ok"]; }\n`,
  );

  const orderField = options.order === undefined
    ? ''
    : typeof options.order === 'string'
    ? `order: ${options.order},`
    : `order: ${JSON.stringify(options.order)},`;
  const baseField = options.base ? `base: ${JSON.stringify(options.base)},` : '';
  const cssExports = options.includeCss === false ? '[]' : `['./panel.css']`;
  const islandsField = options.includeIsland ? `islands: ['./island'],` : '';
  const requiresField = options.includeProcedure
    ? `requires: {
      procedures: [
        {
          protocol: { family: 'netscript.devtools-data', major: 1 },
          id: ${JSON.stringify(`${options.installationId}:listState`)},
          module: './proc',
          export: 'listState',
          kind: 'read',
        },
      ],
    },`
    : '';

  await Deno.writeTextFile(
    join(pkgDir, 'frontend.ts'),
    `export default {
  contract: { family: 'devtools', major: 1 },
  pluginKind: ${JSON.stringify(options.pluginKind)},
  ${baseField}
  ${requiresField}
  contributions: [
    {
      kind: 'panel',
      id: ${JSON.stringify(panelId)},
      apiMajor: 1,
      ${orderField}
      title: 'Inspector',
      zone: 'workers.console/v1',
      routePattern: '/jobs/:id',
      viewExport: './panel',
      ${islandsField}
      cssExports: ${cssExports},
    },
  ],
};\n`,
  );
  await Deno.writeTextFile(
    join(pkgDir, 'deno.json'),
    JSON.stringify(
      {
        name: options.packageName,
        version: '1.0.0',
        exports: options.exportOverride ?? {
          './frontend': './frontend.ts',
          './panel': './panel.ts',
          './island': './island.ts',
          './panel.css': './panel.css',
          './proc': './proc.ts',
        },
      },
      null,
      2,
    ),
  );

  const installedDir = join(projectRoot, 'plugins', options.installationId);
  await Deno.mkdir(installedDir, { recursive: true });
  await Deno.writeTextFile(
    join(installedDir, 'scaffold.plugin.json'),
    JSON.stringify(
      {
        name: options.packageName,
        frontend: { export: './frontend', framework: 'fresh' },
        netscriptInstall: {
          installation: {
            installationId: options.installationId,
            mountId: options.installationId,
            packageName: options.packageName,
            version: '1.0.0',
            source: await Deno.realPath(pkgDir),
          },
        },
      },
      null,
      2,
    ),
  );
  return pkgDir;
}

async function snapshotDir(dir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  try {
    const names: string[] = [];
    for await (const entry of Deno.readDir(dir)) {
      if (entry.isFile) names.push(entry.name);
    }
    names.sort();
    for (const name of names) {
      result[name] = await Deno.readTextFile(join(dir, name));
    }
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return {};
    throw error;
  }
  return result;
}

Deno.test('devtools L12: emits all 6 files with static check imports, forced /_devtools/p/<mountId> routes, and byte-identical skip', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
      base: '/hijack-attempt',
      includeIsland: true,
      includeProcedure: true,
    });
    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'alpha',
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      panelId: 'overview',
      order: -10,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const first = await emitDevtoolsRegistry({ projectRoot }, { fs, process });

    assertEquals(first.transaction.outcome, 'written');
    assertEquals(first.contributionCount, 2);
    assertEquals(first.warnings.length, 1);
    assertStringIncludes(first.warnings[0]!, 'base');

    const targetDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    const snap1 = await snapshotDir(targetDir);
    assertEquals(Object.keys(snap1).sort(), [...DEVTOOLS_FILENAMES].sort());
    assertStringIncludes(snap1['devtools.routes.ts']!, '/_devtools/p/workers/jobs/:id');

    // devtools.check.ts must statically import every generated sibling and referenced plugin module.
    const checkSource = snap1['devtools.check.ts']!;
    assertStringIncludes(checkSource, './devtools.registry.ts');
    assertStringIncludes(checkSource, './devtools.islands.ts');
    assertStringIncludes(checkSource, './devtools.routes.ts');
    assertStringIncludes(checkSource, './devtools.css');
    assertStringIncludes(checkSource, 'frontend.ts');
    assertStringIncludes(checkSource, 'panel.ts');
    assertStringIncludes(checkSource, 'island.ts');
    assertStringIncludes(checkSource, 'panel.css');
    assertStringIncludes(checkSource, 'proc.ts');
    assertStringIncludes(snap1['devtools.css']!, '@layer ns-plugins, ns-app;');

    // Unchanged regeneration is byte-identical and skips the write (zero renames, mtime untouched).
    const regFile = join(targetDir, 'devtools.registry.ts');
    const past = new Date(Date.now() - 60_000);
    await Deno.utime(regFile, past, past);
    const mtimeBefore = (await Deno.stat(regFile)).mtime?.getTime();
    let renames = 0;

    const second = await emitDevtoolsRegistry(
      { projectRoot },
      {
        fs,
        process,
        fileOps: {
          rename: async (oldPath, newPath) => {
            renames += 1;
            await Deno.rename(oldPath, newPath);
          },
        },
      },
    );
    assertEquals(second.transaction.outcome, 'unchanged');
    assertEquals(renames, 0);
    assertEquals((await Deno.stat(regFile)).mtime?.getTime(), mtimeBefore);
    assertEquals(await snapshotDir(targetDir), snap1);

    // Reversed plugin input order produces byte-identical output and still skips the write.
    const discovered = await discoverInstalledFrontendEnvelopes(projectRoot, { fs, process });
    const shuffled = await emitDevtoolsRegistry(
      { projectRoot, plugins: [...discovered.plugins].reverse() },
      { fs, process },
    );
    assertEquals(shuffled.transaction.outcome, 'unchanged');
    assertEquals(await snapshotDir(targetDir), snap1);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('devtools §14: removing the last contribution produces an empty emission with zero dangling imports', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'sagas',
      packageName: '@acme/plugin-sagas',
      pluginKind: 'sagas',
      includeIsland: true,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const generateAll = createContributionRegistryGenerator({ fs, process });

    const before = await generateAll({ projectRoot, dryRun: false });
    assertEquals(before.devtools?.outcome, 'written');
    const targetDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    assertStringIncludes(
      await Deno.readTextFile(join(targetDir, 'devtools.check.ts')),
      'pkg-sagas',
    );

    // Remove the last DevTools plugin and regenerate.
    await Deno.remove(join(projectRoot, 'plugins', 'sagas'), { recursive: true });
    const after = await generateAll({ projectRoot, dryRun: false });
    assertEquals(after.devtools?.outcome, 'written');

    const emptySnap = await snapshotDir(targetDir);
    assertEquals(Object.keys(emptySnap).sort(), [...DEVTOOLS_FILENAMES].sort());
    for (const [name, text] of Object.entries(emptySnap)) {
      assertEquals(
        text.includes('pkg-sagas') || text.includes('@acme/plugin-sagas'),
        false,
        `Dangling import/reference found in ${name}`,
      );
    }
    const check = await process.exec(
      Deno.execPath(),
      ['check', '--unstable-kv', '--no-lock', join(targetDir, 'devtools.check.ts')],
      { cwd: projectRoot },
    );
    assertEquals(check.code, 0, check.stderr);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('devtools L6: out-of-range order (101, -101, 1.5, NaN) is a generate-time error leaving prior set untouched', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'good',
      packageName: '@acme/plugin-good',
      pluginKind: 'good',
      order: 10,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });
    const v1Snap = await snapshotDir(targetDir);

    for (const badOrder of [101, -101, 1.5, 'Number.NaN'] as const) {
      await installDevtoolsFixturePlugin(root, projectRoot, {
        installationId: 'bad-order',
        packageName: '@acme/plugin-bad-order',
        pluginKind: 'bad-order',
        order: badOrder,
      });
      const err = await assertRejects(
        () => emitDevtoolsRegistry({ projectRoot }, { fs, process }),
        DevToolsEmissionError,
      );
      assertEquals(err.code, 'order-out-of-range');
      assertEquals(err.cause instanceof ContributionContractError, true);
      assertEquals((err.cause as ContributionContractError).code, 'order-out-of-range');
      assertEquals(await snapshotDir(targetDir), v1Snap);
      await Deno.remove(join(projectRoot, 'plugins', 'bad-order'), { recursive: true });
    }
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('devtools L12: staged deno check failure and swap rollback leave previous set byte-for-byte untouched', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    const pkgDir = await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'streams',
      packageName: '@acme/plugin-streams',
      pluginKind: 'streams',
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });
    const v1Snap = await snapshotDir(targetDir);

    // 1. Type-broken panel fails staged deno check
    await Deno.writeTextFile(
      join(pkgDir, 'panel.ts'),
      'export const brokenPanel: number = "not-a-number";\n',
    );
    const typeErr = await assertRejects(
      () => emitDevtoolsRegistry({ projectRoot }, { fs, process }),
      ReplaceSetTypeCheckError,
    );
    assertStringIncludes(typeErr.diagnostic, 'TS2322');
    assertStringIncludes(typeErr.diagnostic, 'panel.ts');
    assertEquals(await snapshotDir(targetDir), v1Snap);

    // 2. Restore valid v2, simulate rename swap failure -> rollback restores v1
    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'streams',
      packageName: '@acme/plugin-streams',
      pluginKind: 'streams',
      panelId: 'inspector-v2',
    });
    let attempt = 0;
    const swapErr = await assertRejects(
      () =>
        emitDevtoolsRegistry(
          { projectRoot },
          {
            fs,
            process,
            fileOps: {
              rename: async (oldPath, newPath) => {
                attempt += 1;
                if (attempt === 2) throw new Error('disk rename error');
                await Deno.rename(oldPath, newPath);
              },
            },
          },
        ),
      ReplaceSetSwapError,
    );
    assertEquals(swapErr.rolledBack, true);
    assertEquals(await snapshotDir(targetDir), v1Snap);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('devtools §14 proving gate: killing process mid-generation (SIGKILL) leaves zero partial registry', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
    });
    const driverPath = join(root, 'kill-driver.ts');
    await Deno.writeTextFile(
      driverPath,
      `import { DenoFileSystem } from ${
        JSON.stringify(
          toFileUrl(join(CLI_DIR, 'src/kernel/adapters/runtime/file-system/deno-file-system.ts'))
            .href,
        )
      };
import { DenoProcess } from ${
        JSON.stringify(
          toFileUrl(join(CLI_DIR, 'src/kernel/adapters/runtime/process/deno-process.ts')).href,
        )
      };
import { emitDevtoolsRegistry } from ${JSON.stringify(EMITTER_MODULE_URL)};
const projectRoot = Deno.args[0]!;
await emitDevtoolsRegistry(
  { projectRoot },
  {
    fs: new DenoFileSystem(),
    process: new DenoProcess(),
    hooks: {
      afterStageWrite: async () => {
        console.log('READY_TO_KILL');
        // Only the timer keeps Deno running until the kill; it also ends a driver whose test died.
        await new Promise(() => setTimeout(() => Deno.exit(1), 60_000));
      },
    },
  },
);
`,
    );

    const runAndKillMidStage = async (): Promise<void> => {
      const child = new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--allow-all',
          '--unstable-kv',
          '--config',
          CLI_CONFIG,
          driverPath,
          projectRoot,
        ],
        stdout: 'piped',
        stderr: 'piped',
      }).spawn();
      const reader = child.stdout.getReader();
      const decoder = new TextDecoder();
      let seen = '';
      try {
        while (!seen.includes('READY_TO_KILL')) {
          const { value, done } = await reader.read();
          if (done) break;
          seen += decoder.decode(value, { stream: true });
        }
        assertStringIncludes(seen, 'READY_TO_KILL');
        child.kill('SIGKILL');
        assertEquals((await child.status).signal, 'SIGKILL');
      } finally {
        reader.releaseLock();
        await child.stdout.cancel().catch(() => undefined);
        await child.stderr.cancel().catch(() => undefined);
        await child.status;
      }
    };

    const targetDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    await runAndKillMidStage();
    assertEquals(await new DenoFileSystem().exists(targetDir), false);

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });
    const v1Snap = await snapshotDir(targetDir);

    await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
      panelId: 'inspector-v2',
    });
    await runAndKillMidStage();
    assertEquals(await snapshotDir(targetDir), v1Snap);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('devtools containment: symlinked module export raises PathContainmentError before any write', async () => {
  const { root, projectRoot, outsideDir } = await setupProject();
  try {
    const escapedFile = join(outsideDir, 'escaped.ts');
    await Deno.writeTextFile(escapedFile, 'export const leaked = true;\n');
    const pkgDir = await installDevtoolsFixturePlugin(root, projectRoot, {
      installationId: 'escape',
      packageName: '@acme/plugin-escape',
      pluginKind: 'escape',
    });
    await Deno.remove(join(pkgDir, 'panel.ts'));
    await Deno.symlink(escapedFile, join(pkgDir, 'panel.ts'));

    let writes = 0;
    await assertRejects(
      () =>
        emitDevtoolsRegistry(
          { projectRoot },
          {
            fs: new DenoFileSystem(),
            process: new DenoProcess(),
            fileOps: {
              writeNewFile: async (path, content) => {
                writes += 1;
                await Deno.writeTextFile(path, content, { createNew: true });
              },
            },
          },
        ),
      PathContainmentError,
    );
    assertEquals(writes, 0);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
