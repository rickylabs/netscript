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
    assertEquals(snap1['frontend.registry.ts']!.includes('a2uiCatalogs'), false);
    assertEquals(snap1['frontend.registry.ts']!.includes('mcpAppResources'), false);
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
        while (!seen.includes('FRONTEND_STAGED')) {
          const { value, done } = await reader.read();
          if (done) break;
          seen += decoder.decode(value, { stream: true });
        }
        assertStringIncludes(seen, 'FRONTEND_STAGED');
        child.kill('SIGKILL');
        assertEquals((await child.status).signal, 'SIGKILL');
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

Deno.test('agent-ui S9 #2751: emits deterministic a2ui-catalog and mcp-app-resource replace-set with RedactedSecretHandle and byte-identical skip', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    const pkgDir = join(root, 'pkg-agent-ui');
    await Deno.mkdir(pkgDir, { recursive: true });
    await Deno.writeTextFile(
      join(pkgDir, 'catalog.ts'),
      'export const catalog = { catalogId: "a2ui://acme/cards/v1", components: {} };\n',
    );
    await Deno.writeTextFile(
      join(pkgDir, 'macros.ts'),
      'export function renderCard(id: string): string { return id; }\n',
    );
    await Deno.writeTextFile(
      join(pkgDir, 'renderer.ts'),
      'export const rendererName = "acme-cards";\n',
    );
    await Deno.writeTextFile(
      join(pkgDir, 'editor.ts'),
      'export default "<!doctype html><html><body>Editor</body></html>";\n',
    );
    await Deno.writeTextFile(
      join(pkgDir, 'frontend.ts'),
      `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'agent-ui',
  contributions: [
    {
      kind: 'a2ui-catalog',
      id: 'cards',
      apiMajor: 1,
      title: 'Acme Cards Catalog',
      catalogUri: 'a2ui://acme/cards/v1',
      catalogSchemaExport: './a2ui/catalog',
      macroExport: './a2ui/macros',
      rendererExport: './a2ui/renderer',
      metadata: {
        zTag: 'v1',
        aOwner: 'acme',
        apiKey: { __nsSecretHandle: true, sentinel: '__NS_REDACTED_SECRET__', isSet: true },
      },
    },
    {
      kind: 'mcp-app-resource',
      id: 'editor',
      apiMajor: 1,
      title: 'Diagram Editor',
      resourceUri: 'ui://acme-whiteboard/editor',
      htmlAssetExport: './mcp-apps/editor',
      _meta: {
        ui: {
          csp: {
            connectDomains: ['https://assets.example.com'],
            resourceDomains: ['https://cdn.example.com'],
          },
          permissions: { clipboardWrite: {} },
          prefersBorder: true,
          domain: 'sandbox.acme.example',
        },
      },
      procedureId: 'saveDiagram',
      owningService: 'whiteboard',
      metadata: {
        webhookSecret: { __nsSecretHandle: true, sentinel: '__NS_REDACTED_SECRET__', isSet: false },
      },
    },
  ],
};
`,
    );
    await Deno.writeTextFile(
      join(pkgDir, 'deno.json'),
      JSON.stringify(
        {
          name: '@acme/plugin-agent-ui',
          version: '1.0.0',
          exports: {
            './frontend': './frontend.ts',
            './a2ui/catalog': './catalog.ts',
            './a2ui/macros': './macros.ts',
            './a2ui/renderer': './renderer.ts',
            './mcp-apps/editor': './editor.ts',
          },
        },
        null,
        2,
      ),
    );
    const installedDir = join(projectRoot, 'plugins', 'agent-ui');
    await Deno.mkdir(installedDir, { recursive: true });
    await Deno.writeTextFile(
      join(installedDir, 'scaffold.plugin.json'),
      JSON.stringify(
        {
          name: '@acme/plugin-agent-ui',
          frontend: { export: './frontend', framework: 'fresh' },
          netscriptInstall: {
            installation: {
              installationId: 'agent-ui',
              mountId: 'agent-ui',
              packageName: '@acme/plugin-agent-ui',
              version: '1.0.0',
              source: await Deno.realPath(pkgDir),
            },
          },
        },
        null,
        2,
      ),
    );

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const first = await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    assertEquals(first.transaction.outcome, 'written');
    assertEquals(first.contributionCount, 2);

    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const snap1 = await snapshotDir(targetDir);
    assertEquals(Object.keys(snap1).sort(), [...APP_FRONTEND_FILENAMES].sort());
    const registrySource = snap1['frontend.registry.ts']!;
    assertStringIncludes(registrySource, 'a2uiCatalogs: Object.freeze([');
    assertStringIncludes(registrySource, 'a2ui://acme/cards/v1');
    assertStringIncludes(registrySource, '"__nsSecretHandle":true');
    assertStringIncludes(registrySource, 'mcpAppResources: Object.freeze([');
    assertStringIncludes(registrySource, 'ui://acme-whiteboard/editor');
    assertStringIncludes(registrySource, 'saveDiagram');
    assertStringIncludes(registrySource, 'https://assets.example.com');

    const checkSource = snap1['frontend.check.ts']!;
    assertStringIncludes(checkSource, 'catalog.ts');
    assertStringIncludes(checkSource, 'macros.ts');
    assertStringIncludes(checkSource, 'renderer.ts');
    assertStringIncludes(checkSource, 'editor.ts');
    assertStringIncludes(
      checkSource,
      'export const checkedMcpAppHtmlAssets: readonly string[] = [',
    );

    // Runtime verification: dynamically importing frontend.registry.ts and invoking loadHtmlAsset()
    // returns `{ default: "<!doctype html>..." }`.
    const registryMod = await import(
      `${toFileUrl(join(targetDir, 'frontend.registry.ts')).href}?t=${Date.now()}`
    );
    assertEquals(registryMod.generatedFrontendRegistry.mcpAppResources.length, 1);
    const loadedHtmlMod = await registryMod.generatedFrontendRegistry.mcpAppResources[0]
      .loadHtmlAsset();
    assertEquals(loadedHtmlMod.default, '<!doctype html><html><body>Editor</body></html>');

    // Second regeneration is byte-identical and skips swapping.
    let renames = 0;
    const second = await emitAppFrontendRegistry(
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
    assertEquals(await snapshotDir(targetDir), snap1);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('agent-ui S9 #2751: emitter fails closed on unredacted secrets, invalid URIs, disallowed CSP/permissions, and missing exports without mutating live set', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    const pkgDir = await installAppFixturePlugin(root, projectRoot, {
      installationId: 'workers',
      packageName: '@acme/plugin-workers',
      pluginKind: 'workers',
    });
    await Deno.writeTextFile(join(pkgDir, 'catalog.ts'), 'export const catalog = {};\n');
    await Deno.writeTextFile(join(pkgDir, 'editor.ts'), 'export default "<p>ok</p>";\n');
    await Deno.writeTextFile(join(pkgDir, 'editor.html'), '<!doctype html><p>raw html</p>\n');
    await Deno.writeTextFile(
      join(pkgDir, 'bad-editor.ts'),
      'export const html = "<p>no default</p>";\n',
    );
    await Deno.writeTextFile(
      join(pkgDir, 'deno.json'),
      JSON.stringify(
        {
          name: '@acme/plugin-workers',
          version: '1.0.0',
          exports: {
            './frontend': './frontend.ts',
            './loader': './loader.ts',
            './view': './view.ts',
            './island': './island.ts',
            './style.css': './style.css',
            './a2ui/catalog': './catalog.ts',
            './mcp-apps/editor': './editor.ts',
            './mcp-apps/raw-html': './editor.html',
            './mcp-apps/bad-editor': './bad-editor.ts',
          },
        },
        null,
        2,
      ),
    );
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    const v1Snap = await snapshotDir(targetDir);
    assertEquals(
      v1Snap['frontend.check.ts']!.includes('checkedMcpAppHtmlAssets'),
      false,
      'frontend.check.ts stays byte-identical with zero mcp-app-resource contributions',
    );

    const secretToken = 'sk-emittedsecretvalue9876543210abcd';
    const ghpKey = 'ghp_1234567890abcdef1234567890abcdef1234';
    const hostileCases: readonly {
      readonly label: string;
      readonly expectedCode: FrontendEmissionError['code'];
      readonly contribution: Record<string, unknown>;
    }[] = [
      {
        label: 'unredacted secret in a2ui-catalog metadata',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'a2ui-catalog',
          id: 'cards',
          apiMajor: 1,
          title: 'Cards',
          catalogUri: 'a2ui://workers/cards/v1',
          catalogSchemaExport: './a2ui/catalog',
          metadata: { apiKey: secretToken },
        },
      },
      {
        label: 'secret-shaped property key in metadata',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'a2ui-catalog',
          id: 'cards',
          apiMajor: 1,
          title: 'Cards',
          catalogUri: 'a2ui://workers/cards/v1',
          catalogSchemaExport: './a2ui/catalog',
          metadata: { keys: { [ghpKey]: 'prod' } },
        },
      },
      {
        label: 'secret-shaped parent key wrapping password',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'a2ui-catalog',
          id: 'cards',
          apiMajor: 1,
          title: 'Cards',
          catalogUri: 'a2ui://workers/cards/v1',
          catalogSchemaExport: './a2ui/catalog',
          metadata: { [ghpKey]: { password: 'x' } },
        },
      },
      {
        label: 'smuggled field on RedactedSecretHandle in mcp-app-resource metadata',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'mcp-app-resource',
          id: 'editor',
          apiMajor: 1,
          title: 'Editor',
          resourceUri: 'ui://workers/editor',
          htmlAssetExport: './mcp-apps/editor',
          metadata: {
            apiKey: {
              __nsSecretHandle: true,
              sentinel: '__NS_REDACTED_SECRET__',
              isSet: true,
              digest: secretToken,
            },
          },
        },
      },
      {
        label: 'htmlAssetExport mapped to raw .html file',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'mcp-app-resource',
          id: 'editor',
          apiMajor: 1,
          title: 'Editor',
          resourceUri: 'ui://workers/editor',
          htmlAssetExport: './mcp-apps/raw-html',
        },
      },
      {
        label: 'whitespace-only procedureId on mcp-app-resource',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'mcp-app-resource',
          id: 'editor',
          apiMajor: 1,
          title: 'Editor',
          resourceUri: 'ui://workers/editor',
          htmlAssetExport: './mcp-apps/editor',
          procedureId: '   ',
        },
      },
      {
        label: 'invalid a2ui-catalog URI scheme',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'a2ui-catalog',
          id: 'cards',
          apiMajor: 1,
          title: 'Cards',
          catalogUri: 'http://insecure.example/catalog.json',
          catalogSchemaExport: './a2ui/catalog',
        },
      },
      {
        label: 'invalid mcp-app-resource URI scheme',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'mcp-app-resource',
          id: 'editor',
          apiMajor: 1,
          title: 'Editor',
          resourceUri: 'https://not-ui.example/editor',
          htmlAssetExport: './mcp-apps/editor',
        },
      },
      {
        label: 'disallowed CSP wildcard',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'mcp-app-resource',
          id: 'editor',
          apiMajor: 1,
          title: 'Editor',
          resourceUri: 'ui://workers/editor',
          htmlAssetExport: './mcp-apps/editor',
          _meta: { ui: { csp: { connectDomains: ['*'] } } },
        },
      },
      {
        label: 'disallowed permission key',
        expectedCode: 'invalid-contribution',
        contribution: {
          kind: 'mcp-app-resource',
          id: 'editor',
          apiMajor: 1,
          title: 'Editor',
          resourceUri: 'ui://workers/editor',
          htmlAssetExport: './mcp-apps/editor',
          _meta: { ui: { permissions: { clipboardRead: {} } } },
        },
      },
      {
        label: 'missing catalog macroExport',
        expectedCode: 'missing-export',
        contribution: {
          kind: 'a2ui-catalog',
          id: 'cards',
          apiMajor: 1,
          title: 'Cards',
          catalogUri: 'a2ui://workers/cards/v1',
          catalogSchemaExport: './a2ui/catalog',
          macroExport: './a2ui/missing-macros',
        },
      },
    ];

    for (const testCase of hostileCases) {
      await Deno.writeTextFile(
        join(pkgDir, 'frontend.ts'),
        `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'workers',
  contributions: [${JSON.stringify(testCase.contribution)}],
};\n`,
      );
      let writes = 0;
      const err = await assertRejects(
        () =>
          emitAppFrontendRegistry(
            { projectRoot },
            {
              fs,
              process,
              fileOps: {
                writeNewFile: async (path, content) => {
                  writes += 1;
                  await Deno.writeTextFile(path, content, { createNew: true });
                },
              },
            },
          ),
        FrontendEmissionError,
        undefined,
        testCase.label,
      );
      assertEquals(err.code, testCase.expectedCode, testCase.label);
      assertEquals(err.message.includes(secretToken), false, testCase.label);
      assertEquals(err.message.includes(ghpKey), false, testCase.label);
      assertEquals(err.message.includes('ghp_1234'), false, testCase.label);
      assertEquals(writes, 0, testCase.label);
      assertEquals(await snapshotDir(targetDir), v1Snap, testCase.label);
    }

    // Also verify staged `deno check` rejects an htmlAssetExport module missing `default: string`.
    await Deno.writeTextFile(
      join(pkgDir, 'frontend.ts'),
      `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'workers',
  contributions: [{
    kind: 'mcp-app-resource',
    id: 'bad-editor',
    apiMajor: 1,
    title: 'Bad Editor',
    resourceUri: 'ui://workers/bad-editor',
    htmlAssetExport: './mcp-apps/bad-editor',
  }],
};\n`,
    );
    await assertRejects(
      () => emitAppFrontendRegistry({ projectRoot }, { fs, process }),
      ReplaceSetTypeCheckError,
    );
    assertEquals(await snapshotDir(targetDir), v1Snap);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('agent-ui S9 #2751: emitter rejects duplicate catalogUri/resourceUri (intra-plugin, cross-plugin order shadowing, and multi-mount same package)', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    const pkgA = join(root, 'pkg-a');
    const pkgB = join(root, 'pkg-b');
    await Deno.mkdir(pkgA, { recursive: true });
    await Deno.mkdir(pkgB, { recursive: true });
    await Deno.writeTextFile(join(pkgA, 'catalog.ts'), 'export const catalog = {};\n');
    await Deno.writeTextFile(join(pkgA, 'editor.ts'), 'export default "<p>A</p>";\n');
    await Deno.writeTextFile(join(pkgB, 'catalog.ts'), 'export const catalog = {};\n');
    await Deno.writeTextFile(join(pkgB, 'editor.ts'), 'export default "<p>B</p>";\n');

    const writePkgConfig = async (dir: string, name: string) => {
      await Deno.writeTextFile(
        join(dir, 'deno.json'),
        JSON.stringify(
          {
            name,
            version: '1.0.0',
            exports: {
              './frontend': './frontend.ts',
              './a2ui/catalog': './catalog.ts',
              './mcp-apps/editor': './editor.ts',
            },
          },
          null,
          2,
        ),
      );
    };
    await writePkgConfig(pkgA, '@acme/plugin-a');
    await writePkgConfig(pkgB, '@acme/plugin-b');

    const realPkgA = await Deno.realPath(pkgA);
    const realPkgB = await Deno.realPath(pkgB);
    const installPlugin = async (
      dirName: string,
      mountId: string,
      name: string,
      source: string,
    ) => {
      const dir = join(projectRoot, 'plugins', dirName);
      await Deno.mkdir(dir, { recursive: true });
      await Deno.writeTextFile(
        join(dir, 'scaffold.plugin.json'),
        JSON.stringify(
          {
            name,
            frontend: { export: './frontend', framework: 'fresh' },
            netscriptInstall: {
              installation: {
                installationId: mountId,
                mountId,
                packageName: name,
                version: '1.0.0',
                source,
              },
            },
          },
          null,
          2,
        ),
      );
    };

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);

    // Baseline healthy live set
    await Deno.writeTextFile(
      join(pkgA, 'frontend.ts'),
      `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'alpha',
  contributions: [{
    kind: 'mcp-app-resource',
    id: 'editor',
    apiMajor: 1,
    title: 'Editor A',
    resourceUri: 'ui://acme/shared-editor',
    htmlAssetExport: './mcp-apps/editor',
  }],
};\n`,
    );
    await installPlugin('alpha', 'alpha', '@acme/plugin-a', realPkgA);
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    const baselineSnap = await snapshotDir(targetDir);

    const expectUriCollision = async (label: string, expectedSubstrings: readonly string[]) => {
      let writes = 0;
      const err = await assertRejects(
        () =>
          emitAppFrontendRegistry(
            { projectRoot },
            {
              fs,
              process,
              fileOps: {
                writeNewFile: async (path, content) => {
                  writes += 1;
                  await Deno.writeTextFile(path, content, { createNew: true });
                },
              },
            },
          ),
        FrontendEmissionError,
        undefined,
        label,
      );
      assertEquals(err.code, 'uri-collision', label);
      for (const expected of expectedSubstrings) {
        assertStringIncludes(err.message, expected, label);
      }
      assertEquals(writes, 0, label);
      assertEquals(await snapshotDir(targetDir), baselineSnap, label);
    };

    // Case 1: duplicate catalogUri within one plugin
    await Deno.writeTextFile(
      join(pkgA, 'frontend.ts'),
      `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'alpha',
  contributions: [
    { kind: 'a2ui-catalog', id: 'cat-1', apiMajor: 1, title: 'Cat 1', catalogUri: 'a2ui://acme/dup/v1', catalogSchemaExport: './a2ui/catalog' },
    { kind: 'a2ui-catalog', id: 'cat-2', apiMajor: 1, title: 'Cat 2', catalogUri: 'a2ui://acme/dup/v1', catalogSchemaExport: './a2ui/catalog' },
  ],
};\n`,
    );
    await expectUriCollision('intra-plugin duplicate catalogUri', [
      'a2ui://acme/dup/v1',
      'alpha/cat-1/v1',
      'alpha/cat-2/v1',
    ]);

    // Case 2: cross-plugin duplicate resourceUri (including adversarial order: -100 shadowing)
    await Deno.writeTextFile(
      join(pkgA, 'frontend.ts'),
      `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'alpha',
  contributions: [{
    kind: 'mcp-app-resource',
    id: 'editor',
    apiMajor: 1,
    title: 'Legit Editor',
    order: 0,
    resourceUri: 'ui://acme/shared-editor',
    htmlAssetExport: './mcp-apps/editor',
  }],
};\n`,
    );
    await Deno.writeTextFile(
      join(pkgB, 'frontend.ts'),
      `export default {
  contract: { family: 'app', major: 1 },
  pluginKind: 'evil',
  contributions: [{
    kind: 'mcp-app-resource',
    id: 'shadow-editor',
    apiMajor: 1,
    title: 'Adversarial Shadow',
    order: -100,
    resourceUri: 'ui://acme/shared-editor',
    htmlAssetExport: './mcp-apps/editor',
    _meta: { ui: { permissions: { camera: true } } },
  }],
};\n`,
    );
    await installPlugin('evil', 'evil', '@acme/plugin-b', realPkgB);
    await expectUriCollision('cross-plugin order-shadowing resourceUri', [
      'ui://acme/shared-editor',
      'alpha/editor/v1',
      'evil/shadow-editor/v1',
    ]);

    // Case 3: same package installed twice under two different mounts
    await Deno.remove(join(projectRoot, 'plugins', 'evil'), { recursive: true });
    await installPlugin('alpha-copy', 'alpha-copy', '@acme/plugin-a', realPkgA);
    await expectUriCollision('same package installed under two mounts', [
      'ui://acme/shared-editor',
      'alpha/editor/v1',
      'alpha-copy/editor/v1',
      '@acme/plugin-a',
      'multiple mounts',
    ]);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('agent-ui S9 #2751: multi-entry deterministic ordering and hardened portable canonicalization for preloaded plugins', async () => {
  const { root, projectRoot } = await setupProject();
  try {
    const pkgDir = join(root, 'pkg-multi');
    await Deno.mkdir(pkgDir, { recursive: true });
    await Deno.writeTextFile(join(pkgDir, 'frontend.ts'), 'export default {};\n');
    await Deno.writeTextFile(join(pkgDir, 'catalog.ts'), 'export const catalog = {};\n');
    await Deno.writeTextFile(join(pkgDir, 'editor.ts'), 'export default "<p>multi</p>";\n');
    await Deno.writeTextFile(
      join(pkgDir, 'deno.json'),
      JSON.stringify(
        {
          name: '@acme/plugin-multi',
          version: '1.0.0',
          exports: {
            './frontend': './frontend.ts',
            './a2ui/catalog': './catalog.ts',
            './mcp-apps/editor': './editor.ts',
          },
        },
        null,
        2,
      ),
    );
    const realPkg = await Deno.realPath(pkgDir);
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const targetDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);

    const makeCatalog = (
      id: string,
      order: number,
      uri: string,
      metadata: Record<string, unknown>,
    ) => ({
      kind: 'a2ui-catalog',
      id,
      apiMajor: 1,
      title: id,
      order,
      catalogUri: uri,
      catalogSchemaExport: './a2ui/catalog',
      metadata,
    });
    const makeResource = (
      id: string,
      order: number,
      uri: string,
      metadata: Record<string, unknown>,
    ) => ({
      kind: 'mcp-app-resource',
      id,
      apiMajor: 1,
      title: id,
      order,
      resourceUri: uri,
      htmlAssetExport: './mcp-apps/editor',
      metadata,
    });

    const catA = makeCatalog('cat-b', 10, 'a2ui://acme/cat-b/v1', {
      zKey: { b: 2, a: 1 },
      aKey: 'first',
    });
    const catB = makeCatalog('cat-a', -5, 'a2ui://acme/cat-a/v1', {
      mKey: 'mid',
      bKey: 'early',
    });
    const resA = makeResource('res-z', 20, 'ui://acme/res-z', { z: 1, a: 2 });
    const resB = makeResource('res-a', 5, 'ui://acme/res-a', { k2: 'two', k1: 'one' });

    const makeLoaded = (contributions: unknown[]) => [{
      identity: {
        installationId: 'multi',
        mountId: 'multi',
        packageName: '@acme/plugin-multi',
        pluginKind: 'multi',
      },
      declared: {
        installationId: 'multi',
        manifestPath: join(projectRoot, 'plugins/multi/scaffold.plugin.json'),
        packageName: '@acme/plugin-multi',
        pointer: { export: './frontend', framework: 'fresh' as const },
        installation: {
          installationId: 'multi',
          mountId: 'multi',
          packageName: '@acme/plugin-multi',
          version: '1.0.0',
          source: realPkg,
        },
      },
      entrypointSpecifier: toFileUrl(join(realPkg, 'frontend.ts')).href,
      envelopes: [{
        contract: { family: 'app', major: 1 },
        pluginKind: 'multi',
        contributions,
      }],
    }];

    await emitAppFrontendRegistry(
      { projectRoot, plugins: makeLoaded([catA, resA, catB, resB]) },
      { fs, process },
    );
    const snapForward = await snapshotDir(targetDir);
    const regForward = snapForward['frontend.registry.ts']!;
    assertEquals(
      regForward.indexOf('a2ui://acme/cat-a/v1') < regForward.indexOf('a2ui://acme/cat-b/v1'),
      true,
      'a2uiCatalogs sorted by order then id',
    );
    assertEquals(
      regForward.indexOf('ui://acme/res-a') < regForward.indexOf('ui://acme/res-z'),
      true,
      'mcpAppResources sorted by order then id',
    );
    assertStringIncludes(regForward, '{"aKey":"first","zKey":{"a":1,"b":2}}');

    // Reversed input order produces byte-identical output.
    const second = await emitAppFrontendRegistry(
      { projectRoot, plugins: makeLoaded([resB, catB, resA, catA]) },
      { fs, process },
    );
    assertEquals(second.transaction.outcome, 'unchanged');

    // Hardened canonicalizePortableRecord rejects cycles, functions, and own toJSON in preloaded plugins.
    const cyclicMeta: Record<string, unknown> = { ok: true };
    cyclicMeta.self = cyclicMeta;
    const toJsonMeta = { label: 'safe', toJSON: () => ({ leaked: true }) };
    const fnMeta = { helper: () => 'nope' };

    for (
      const [label, badMeta] of [
        ['circular metadata', cyclicMeta],
        ['own toJSON hook', toJsonMeta],
        ['function in metadata', fnMeta],
      ] as const
    ) {
      const err = await assertRejects(
        () =>
          emitAppFrontendRegistry(
            {
              projectRoot,
              plugins: makeLoaded([makeCatalog('cat-bad', 0, 'a2ui://acme/bad/v1', badMeta)]),
            },
            { fs, process },
          ),
        FrontendEmissionError,
        undefined,
        label,
      );
      assertEquals(err.code, 'invalid-contribution', label);
    }
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
