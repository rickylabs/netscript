import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import { ReplaceSetSwapError, ReplaceSetTypeCheckError } from '../replace-set/mod.ts';
import {
  APP_FRONTEND_FILENAMES,
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  emitAppFrontendRegistry,
  FrontendEmissionError,
} from './mod.ts';

const CLI_DIR = resolve(dirname(fromFileUrl(import.meta.url)), '../../../../..');
const CLI_CONFIG = join(CLI_DIR, 'deno.json');
const EMITTER_MODULE_URL = toFileUrl(resolve(dirname(fromFileUrl(import.meta.url)), 'mod.ts')).href;

interface AppFixturePluginOptions {
  readonly installationId: string;
  readonly packageName: string;
  readonly pluginKind: string;
  readonly base?: string;
  readonly routePattern?: string;
  readonly routeId?: string;
  readonly loaderSource?: string;
  readonly viewSource?: string;
}

async function setupProject(): Promise<{ root: string; projectRoot: string; outsideDir: string }> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-frontend-emit-' });
  const projectRoot = join(root, 'project');
  const outsideDir = join(root, 'outside');
  await Deno.mkdir(projectRoot, { recursive: true });
  await Deno.mkdir(outsideDir, { recursive: true });
  await Deno.writeTextFile(join(projectRoot, 'deno.json'), '{}\n');
  return { root, projectRoot, outsideDir };
}

async function installAppFixturePlugin(
  root: string,
  projectRoot: string,
  options: AppFixturePluginOptions,
): Promise<string> {
  const pkgDir = join(root, `pkg-${options.installationId}`);
  await Deno.mkdir(pkgDir, { recursive: true });
  await Deno.writeTextFile(
    join(pkgDir, 'loader.ts'),
    options.loaderSource ??
      `export async function load(id: string): Promise<string> { return "${options.installationId}:" + id; }\n`,
  );
  await Deno.writeTextFile(
    join(pkgDir, 'view.ts'),
    options.viewSource ??
      `export function render(title: string): string { return "${options.installationId}:" + title; }\n`,
  );
  await Deno.writeTextFile(
    join(pkgDir, 'island.ts'),
    `export const counterIsland = "${options.installationId}-island";\n`,
  );
  await Deno.writeTextFile(join(pkgDir, 'style.css'), `.${options.installationId} { gap: 4px; }\n`);

  const routeId = options.routeId ?? 'detail';
  const routePattern = options.routePattern ?? '/items/:id';
  const baseField = options.base ? `base: ${JSON.stringify(options.base)},` : '';
  await Deno.writeTextFile(
    join(pkgDir, 'frontend.ts'),
    `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: ${JSON.stringify(options.pluginKind)},
  ${baseField}
  contributions: [
    {
      kind: 'route',
      id: ${JSON.stringify(routeId)},
      apiMajor: 1,
      title: 'Item Detail',
      routePattern: ${JSON.stringify(routePattern)},
      loaderExport: './loader',
      viewExport: './view',
      cssExports: ['./style.css'],
    },
    {
      kind: 'zone',
      id: 'dashboard-card',
      apiMajor: 1,
      title: 'Dashboard Card',
      zone: 'app.dashboard.panels/v1',
      viewExport: './view',
    },
    {
      kind: 'island',
      id: 'counter',
      apiMajor: 1,
      title: 'Counter',
      moduleSpec: './island',
      exportName: 'counterIsland',
      hydration: 'visible',
    },
    {
      kind: 'nav',
      id: 'main-link',
      apiMajor: 1,
      title: 'Items',
      zone: 'app.nav.sidebar/v1',
      target: { kind: 'route', routeId: ${JSON.stringify(routeId)} },
    },
    {
      kind: 'procedure',
      id: 'list-items',
      apiMajor: 1,
      title: 'List Items',
      procedureId: 'listItems',
      owningService: 'items-svc',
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
        exports: {
          './frontend': './frontend.ts',
          './loader': './loader.ts',
          './view': './view.ts',
          './island': './island.ts',
          './style.css': './style.css',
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

Deno.test('frontend #930: emits full 6+1 set with static check imports, basePath, and byte-identical skip', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
      base: '/ops/workers',
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const first = await emitAppFrontendRegistry(
      { projectRoot, host: { basePath: '/admin' } },
      { fs, process },
    );

    assertEquals(first.transaction.outcome, 'written');
    assertEquals(first.contributionCount, 5);

    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const snap1 = await snapshotDir(targetDir);
    assertEquals(Object.keys(snap1).sort(), [...APP_FRONTEND_FILENAMES].sort());
    assertStringIncludes(snap1['frontend.routes.ts']!, '/admin/ops/workers/items/:id');
    assertStringIncludes(snap1['frontend.gateway.ts']!, '/admin/api/plugins/workers/listItems');

    const checkSource = snap1['frontend.check.ts']!;
    assertStringIncludes(checkSource, './frontend.registry.ts');
    assertStringIncludes(checkSource, './frontend.islands.ts');
    assertStringIncludes(checkSource, './frontend.routes.ts');
    assertStringIncludes(checkSource, './frontend.gateway.ts');
    assertStringIncludes(checkSource, './frontend.css');
    assertStringIncludes(checkSource, 'frontend.ts');
    assertStringIncludes(checkSource, 'loader.ts');
    assertStringIncludes(checkSource, 'view.ts');
    assertStringIncludes(checkSource, 'island.ts');
    assertStringIncludes(checkSource, 'style.css');
    assertStringIncludes(snap1['frontend.css']!, '@layer ns-plugins, ns-app;');

    // Unchanged regeneration is byte-identical and skips the write.
    const regPath = join(targetDir, 'frontend.registry.ts');
    const past = new Date(Date.now() - 60_000);
    await Deno.utime(regPath, past, past);
    const mtimeBefore = (await Deno.stat(regPath)).mtime?.getTime();
    let renames = 0;

    const second = await emitAppFrontendRegistry(
      { projectRoot, host: { basePath: '/admin' } },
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
    assertEquals((await Deno.stat(regPath)).mtime?.getTime(), mtimeBefore);
    assertEquals(await snapshotDir(targetDir), snap1);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('frontend #930 gate: staged failure (type error and swap error) leaves previous set untouched', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    const pkgDir = await installAppFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    const v1Snap = await snapshotDir(targetDir);

    // 1. Staged deno check failure leaves v1 untouched
    await Deno.writeTextFile(
      join(pkgDir, 'view.ts'),
      'export const brokenView: number = "bad-type";\n',
    );
    const typeErr = await assertRejects(
      () => emitAppFrontendRegistry({ projectRoot }, { fs, process }),
      ReplaceSetTypeCheckError,
    );
    assertStringIncludes(typeErr.diagnostic, 'TS2322');
    assertStringIncludes(typeErr.diagnostic, 'view.ts');
    assertEquals(await snapshotDir(targetDir), v1Snap);

    // 2. Restore valid v2, force rename swap failure -> backup rollback preserves v1
    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
      routeId: 'detail-v2',
    });
    let attempt = 0;
    const swapErr = await assertRejects(
      () =>
        emitAppFrontendRegistry(
          { projectRoot },
          {
            fs,
            process,
            fileOps: {
              rename: async (oldPath, newPath) => {
                attempt += 1;
                if (attempt === 2) throw new Error('simulated swap failure');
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

Deno.test('frontend #930: rejects basePath, route-pattern, and reserved-path collisions before any write', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'alpha',
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      base: '/ops',
      routePattern: '/jobs/:id',
    });
    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'beta',
      packageName: '@acme/plugin-beta',
      pluginKind: 'beta',
      base: '/ops/sub',
      routePattern: '/jobs/:jobId',
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const err = await assertRejects(
      () => emitAppFrontendRegistry({ projectRoot }, { fs, process }),
      FrontendEmissionError,
    );
    assertEquals(err.code, 'base-path-collision');
    assertEquals(await fs.exists(join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR)), false);

    // Reserved path under host basePath also rejected before any write
    await Deno.remove(join(projectRoot, 'plugins/beta'), { recursive: true });
    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'alpha',
      packageName: '@acme/plugin-alpha',
      pluginKind: 'alpha',
      base: '/api/plugins/hijack',
    });
    const reservedErr = await assertRejects(
      () => emitAppFrontendRegistry({ projectRoot, host: { basePath: '/admin' } }, { fs, process }),
      FrontendEmissionError,
    );
    assertEquals(reservedErr.code, 'reserved-path');
    assertEquals(await fs.exists(join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR)), false);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('frontend #930 proving gate: killing process mid-generation (SIGKILL) leaves zero partial registry', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
    });
    const driverPath = join(root, 'kill-frontend-driver.ts');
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
import { emitAppFrontendRegistry } from ${JSON.stringify(EMITTER_MODULE_URL)};
const projectRoot = Deno.args[0]!;
await emitAppFrontendRegistry(
  { projectRoot },
  {
    fs: new DenoFileSystem(),
    process: new DenoProcess(),
    hooks: {
      afterStageWrite: async () => {
        console.log('FRONTEND_STAGED');
        await new Promise(() => {});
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
        while (!seen.includes('FRONTEND_STAGED')) {
          const { value, done } = await reader.read();
          if (done) break;
          seen += decoder.decode(value, { stream: true });
        }
        assertStringIncludes(seen, 'FRONTEND_STAGED');
        child.kill('SIGKILL');
      } finally {
        reader.releaseLock();
        await child.stdout.cancel().catch(() => undefined);
        await child.stderr.cancel().catch(() => undefined);
        await child.status;
      }
    };

    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    await runAndKillMidStage();
    assertEquals(await new DenoFileSystem().exists(targetDir), false);

    // Emit v1, mutate to v2, SIGKILL mid-stage -> v1 remains completely intact.
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    const v1Snap = await snapshotDir(targetDir);

    await installAppFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
      routeId: 'detail-v2',
    });
    await runAndKillMidStage();
    assertEquals(await snapshotDir(targetDir), v1Snap);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('frontend containment: symlink escape in plugin export raises PathContainmentError before any write', async () => {
  const { root, projectRoot, outsideDir } = await setupProject();
  try {
    const escapedFile = join(outsideDir, 'escaped.ts');
    await Deno.writeTextFile(escapedFile, 'export const leaked = true;\n');
    const pkgDir = await installAppFixturePlugin(root, projectRoot, {
      installationId: 'escape',
      packageName: '@acme/plugin-escape',
      pluginKind: 'escape',
    });
    await Deno.remove(join(pkgDir, 'view.ts'));
    await Deno.symlink(escapedFile, join(pkgDir, 'view.ts'));

    let writes = 0;
    await assertRejects(
      () =>
        emitAppFrontendRegistry(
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
