import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { walk } from '@std/fs';
import { fromFileUrl, join } from '@std/path';
import {
  computeStarterBodySha256,
  createPluginAdapter,
  parseStarterProvenance,
  textArtifact,
} from '@netscript/plugin/adapter';
import { aiAdapterPlugin } from '../../../../../../../plugins/ai/src/adapter/plugin.ts';
import aiMeta from '../../../../../../../plugins/ai/deno.json' with { type: 'json' };
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import {
  addPluginResource,
  createPluginResourceCommand,
  createPluginResourceProbe,
  type ProbedPluginResourceEmission,
} from './mod.ts';

const REPO_ROOT = fromFileUrl(new URL('../../../../../../../', import.meta.url));
const AI_PLUGIN_ROOT = join(REPO_ROOT, 'plugins', 'ai');

async function snapshotDir(root: string): Promise<readonly (readonly [string, number[]])[]> {
  const entries: Array<readonly [string, number[]]> = [];
  for await (const entry of walk(root, { includeDirs: false, followSymlinks: false })) {
    const rel = entry.path.slice(root.length + 1).replaceAll('\\', '/');
    if (entry.isSymlink) {
      entries.push([`symlink:${rel}`, []]);
    } else {
      entries.push([rel, [...await Deno.readFile(entry.path)]]);
    }
  }
  return entries.sort(([left], [right]) => left.localeCompare(right));
}

async function createWorkspaceWithInstalledAi(
  options: { readonly includeAiPlugin?: boolean } = {},
): Promise<{
  readonly root: string;
  readonly appDir: string;
  readonly cleanup: () => Promise<void>;
}> {
  const root = await Deno.realPath(
    await Deno.makeTempDir({ prefix: 'netscript-resource-add-' }),
  );
  const appDir = join(root, 'apps', 'web');
  await Deno.mkdir(appDir, { recursive: true });
  await Deno.writeTextFile(
    join(root, 'appsettings.json'),
    JSON.stringify(
      {
        NetScript: {
          Name: 'starter-fixture',
          Apps: {
            web: { Type: 'app', Enabled: true, Workdir: 'apps/web' },
          },
          Plugins: {},
          Services: {},
        },
      },
      null,
      2,
    ) + '\n',
  );
  await Deno.writeTextFile(
    join(root, 'deno.json'),
    JSON.stringify({ workspace: ['apps/web'], imports: {} }, null, 2) + '\n',
  );
  await Deno.writeTextFile(join(root, 'deno.lock'), '{"version":"5"}\n');
  await Deno.writeTextFile(join(appDir, 'deno.json'), '{}\n');

  if (options.includeAiPlugin !== false) {
    const aiDir = join(root, 'ai');
    await Deno.mkdir(aiDir, { recursive: true });
    const sourceRoot = await Deno.realPath(AI_PLUGIN_ROOT);
    const manifest = JSON.parse(await Deno.readTextFile(join(sourceRoot, 'scaffold.plugin.json')));
    await Deno.writeTextFile(
      join(aiDir, 'scaffold.plugin.json'),
      JSON.stringify(
        {
          ...manifest,
          netscriptInstall: {
            installation: {
              installationId: 'ai',
              mountId: 'ai',
              packageName: '@netscript/plugin-ai',
              version: aiMeta.version,
              source: sourceRoot,
            },
          },
        },
        null,
        2,
      ) + '\n',
    );
  }

  return {
    root,
    appDir,
    cleanup: () => Deno.remove(root, { recursive: true }),
  };
}

Deno.test('one generator, two callers: ai chat-route from plugin scaffold and plugin resource add --app are byte-identical', async () => {
  const wsScaffold = await createWorkspaceWithInstalledAi();
  const wsResourceAdd = await createWorkspaceWithInstalledAi();
  const wsHeadless = await createWorkspaceWithInstalledAi();
  const fs = new DenoFileSystem();
  const process = new DenoProcess();
  const messages: string[] = [];

  try {
    // Caller 1a: plugin's existing scaffold path with AppTarget.
    const scaffold = createPluginAdapter(aiAdapterPlugin).toScaffold();
    const scaffoldResult = await scaffold({
      workspaceRoot: wsScaffold.root,
      options: { includeSamples: true },
      dryRun: false,
      target: { app: 'apps/web', framework: 'fresh' },
      logger: {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    });
    assertEquals(scaffoldResult.status, 'applied');
    assert(scaffoldResult.createdFiles.includes('apps/web/routes/chat.tsx'));

    // Caller 1b: plugin's existing headless scaffold path without AppTarget.
    const headlessResult = await scaffold({
      workspaceRoot: wsHeadless.root,
      options: { includeSamples: true },
      dryRun: false,
      logger: {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    });
    assertEquals(headlessResult.status, 'applied');
    assert(headlessResult.createdFiles.includes('ai/routes/chat.tsx'));

    // Caller 2: `netscript plugin resource add ai chat-route --app web` through the real scoped probe.
    const command = createPluginResourceCommand({
      fs,
      resolveProjectRoot: () => Promise.resolve(wsResourceAdd.root),
      probeResource: createPluginResourceProbe({ fs, process, denoCommand: Deno.execPath() }),
      print: (line) => messages.push(line),
    });
    await command.parse(['add', 'ai', 'chat-route', '--app', 'web']);

    const bytesFromScaffold = await Deno.readFile(
      join(wsScaffold.root, 'apps/web/routes/chat.tsx'),
    );
    const bytesFromHeadless = await Deno.readFile(join(wsHeadless.root, 'ai/routes/chat.tsx'));
    const bytesFromResourceAdd = await Deno.readFile(
      join(wsResourceAdd.root, 'apps/web/routes/chat.tsx'),
    );

    assertEquals(bytesFromResourceAdd, bytesFromScaffold);
    assertEquals(bytesFromResourceAdd, bytesFromHeadless);

    // D7 separation: starter add does not touch live transactional registries.
    assertEquals(await fs.exists(join(wsResourceAdd.root, '.netscript')), false);

    // Provenance header is present, parseable, and identifies plugin, resource, and version.
    const content = new TextDecoder().decode(bytesFromResourceAdd);
    const parsed = parseStarterProvenance(content);
    assert(parsed !== null);
    assertEquals(parsed.provenance, {
      plugin: '@netscript/plugin-ai',
      resource: 'chat-route',
      version: aiMeta.version,
      sha256: await computeStarterBodySha256(parsed.body),
    });
    assertStringIncludes(parsed.body, 'createNetScriptChatConnection');
    assertStringIncludes(messages[0] ?? '', 'Created starter: apps/web/routes/chat.tsx');
  } finally {
    await wsScaffold.cleanup();
    await wsResourceAdd.cleanup();
    await wsHeadless.cleanup();
  }
});

Deno.test('drift is reported, never overwritten on re-add; unedited starter is recognised as clean via provenance header', async () => {
  const ws = await createWorkspaceWithInstalledAi();
  const fs = new DenoFileSystem();
  const process = new DenoProcess();
  const probeResource = createPluginResourceProbe({ fs, process, denoCommand: Deno.execPath() });

  try {
    const firstMessages: string[] = [];
    const runCommand = async (out: string[]): Promise<void> => {
      const cmd = createPluginResourceCommand({
        fs,
        resolveProjectRoot: () => Promise.resolve(ws.root),
        probeResource,
        print: (line) => out.push(line),
      });
      await cmd.parse(['add', 'ai', 'chat-route', '--app', 'apps/web']);
    };

    await runCommand(firstMessages);
    const targetFile = join(ws.root, 'apps/web/routes/chat.tsx');
    const landedBytes = await Deno.readFile(targetFile);
    assertStringIncludes(firstMessages[0] ?? '', 'Created starter: apps/web/routes/chat.tsx');

    // Re-add on unedited starter recognises it as clean through its provenance header.
    const cleanMessages: string[] = [];
    await runCommand(cleanMessages);
    assertStringIncludes(
      cleanMessages[0] ?? '',
      'Clean starter (unchanged): apps/web/routes/chat.tsx',
    );
    assertEquals(await Deno.readFile(targetFile), landedBytes);

    // Edit the landed starter, then re-add: drift is reported, file is named, bytes stay unchanged.
    const editedText = `${new TextDecoder().decode(landedBytes)}\n// app-owned customization\n`;
    await Deno.writeTextFile(targetFile, editedText);
    const editedBytes = await Deno.readFile(targetFile);

    const driftMessages: string[] = [];
    await runCommand(driftMessages);
    assertStringIncludes(
      driftMessages[0] ?? '',
      'Drift detected (preserved, not overwritten): apps/web/routes/chat.tsx (local-edit)',
    );
    assertEquals(await Deno.readFile(targetFile), editedBytes);

    // Hand-authored file without provenance header is also preserved and reported as drift.
    const unmanagedText = 'export default function HandWrittenChat() { return null; }\n';
    await Deno.writeTextFile(targetFile, unmanagedText);
    const unmanagedMessages: string[] = [];
    await runCommand(unmanagedMessages);
    assertStringIncludes(
      unmanagedMessages[0] ?? '',
      'Drift detected (preserved, not overwritten): apps/web/routes/chat.tsx (missing-provenance)',
    );
    assertEquals(await Deno.readTextFile(targetFile), unmanagedText);
  } finally {
    await ws.cleanup();
  }
});

Deno.test('refuses starter referencing an unexposed procedure before writing any file (S-13)', async () => {
  const ws = await createWorkspaceWithInstalledAi({ includeAiPlugin: false });
  const fs = new DenoFileSystem();

  try {
    const before = await snapshotDir(ws.appDir);

    // Case 1: requiredProcedures declares a procedure the plugin does not expose.
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'org-console', app: 'web' },
          {
            fs,
            probeResource: (): Promise<ProbedPluginResourceEmission> =>
              Promise.resolve({
                pluginName: '@example/plugin-demo',
                pluginKind: 'demo',
                pluginVersion: '1.0.0',
                resourceName: 'org-console',
                resourceTarget: 'frontend',
                requiredProcedures: ['describe', 'listOrgs'],
                exposedProcedures: ['describe', 'session'],
                artifacts: [
                  textArtifact('apps/web/routes/orgs.tsx', 'export default () => null;\n'),
                ],
              }),
          },
        ),
      ScaffoldValidationError,
      'listOrgs',
    );
    assertEquals(await snapshotDir(ws.appDir), before);

    // Case 2: emitted starter code calls an unexposed gateway procedure directly.
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'ghost-route', app: 'web' },
          {
            fs,
            probeResource: (): Promise<ProbedPluginResourceEmission> =>
              Promise.resolve({
                pluginName: '@example/plugin-demo',
                pluginKind: 'demo',
                pluginVersion: '1.0.0',
                resourceName: 'ghost-route',
                resourceTarget: 'frontend',
                requiredProcedures: [],
                exposedProcedures: ['describe'],
                artifacts: [
                  textArtifact(
                    'apps/web/routes/ghost.tsx',
                    "export const load = () => fetch('/api/plugins/demo/fabricatedEndpoint');\n",
                  ),
                ],
              }),
          },
        ),
      ScaffoldValidationError,
      'fabricatedEndpoint',
    );
    assertEquals(await snapshotDir(ws.appDir), before);
  } finally {
    await ws.cleanup();
  }
});

Deno.test('rejects ../ traversal and symlink escape in --app and emitted artifact paths with PathContainmentError before any write', async () => {
  const ws = await createWorkspaceWithInstalledAi({ includeAiPlugin: false });
  const outside = await Deno.realPath(await Deno.makeTempDir({ prefix: 'netscript-outside-' }));
  const fs = new DenoFileSystem();

  try {
    const before = await snapshotDir(ws.appDir);

    // 1. ../ traversal in --app
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'page', app: '../outside' },
          {
            fs,
            probeResource: () => {
              throw new Error('probe must not run for escaping --app');
            },
          },
        ),
      PathContainmentError,
    );

    // 2. symlink escape in --app
    const linkedApp = join(ws.root, 'apps', 'escaped');
    await Deno.symlink(outside, linkedApp);
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'page', app: 'apps/escaped' },
          {
            fs,
            probeResource: () => {
              throw new Error('probe must not run for symlink-escaping --app');
            },
          },
        ),
      PathContainmentError,
    );

    // 3. ../ traversal in emitted artifact #2 prevents writing artifact #1
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'multi', app: 'web' },
          {
            fs,
            probeResource: (): Promise<ProbedPluginResourceEmission> =>
              Promise.resolve({
                pluginName: '@example/plugin-demo',
                pluginKind: 'demo',
                pluginVersion: '1.0.0',
                resourceName: 'multi',
                resourceTarget: 'frontend',
                requiredProcedures: [],
                exposedProcedures: [],
                artifacts: [
                  textArtifact('apps/web/routes/ok.tsx', 'export default () => null;\n'),
                  textArtifact('apps/web/../../escaped.tsx', 'export const bad = true;\n'),
                ],
              }),
          },
        ),
      PathContainmentError,
    );
    assertEquals(await snapshotDir(ws.appDir), before);

    // 4. symlink escape inside app routes/ prevents writing artifact #1
    await Deno.mkdir(join(ws.appDir, 'routes'), { recursive: true });
    await Deno.symlink(outside, join(ws.appDir, 'routes', 'linked-out'));
    const beforeSymlinkRun = await snapshotDir(ws.appDir);
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'multi', app: 'web' },
          {
            fs,
            probeResource: (): Promise<ProbedPluginResourceEmission> =>
              Promise.resolve({
                pluginName: '@example/plugin-demo',
                pluginKind: 'demo',
                pluginVersion: '1.0.0',
                resourceName: 'multi',
                resourceTarget: 'frontend',
                requiredProcedures: [],
                exposedProcedures: [],
                artifacts: [
                  textArtifact('apps/web/routes/ok.tsx', 'export default () => null;\n'),
                  textArtifact('apps/web/routes/linked-out/evil.tsx', 'export const bad = true;\n'),
                ],
              }),
          },
        ),
      PathContainmentError,
    );
    assertEquals(await snapshotDir(ws.appDir), beforeSymlinkRun);
    assertEquals(await fs.exists(join(outside, 'evil.tsx')), false);
  } finally {
    await ws.cleanup();
    await Deno.remove(outside, { recursive: true });
  }
});

Deno.test('failed add rolls back partial writes and leaves app byte-identical', async () => {
  const ws = await createWorkspaceWithInstalledAi({ includeAiPlugin: false });
  const realFs = new DenoFileSystem();

  try {
    const before = await snapshotDir(ws.appDir);
    let writeCalls = 0;
    const failingFs: FileSystemPort = {
      readFile: (path) => realFs.readFile(path),
      writeFile: async (path, content) => {
        writeCalls += 1;
        if (writeCalls === 2) {
          throw new Error('simulated disk full on second starter file');
        }
        await realFs.writeFile(path, content);
      },
      exists: (path) => realFs.exists(path),
      createDir: (path) => realFs.createDir(path),
      readDir: (path) => realFs.readDir(path),
      copy: (src, dest) => realFs.copy(src, dest),
      walk: (path) => realFs.walk(path),
      remove: (path) => realFs.remove(path),
      stat: (path) => realFs.stat(path),
      physicalPath: (path) => realFs.physicalPath(path),
    };

    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'demo', resource: 'bundle', app: 'web' },
          {
            fs: failingFs,
            probeResource: (): Promise<ProbedPluginResourceEmission> =>
              Promise.resolve({
                pluginName: '@example/plugin-demo',
                pluginKind: 'demo',
                pluginVersion: '1.0.0',
                resourceName: 'bundle',
                resourceTarget: 'frontend',
                requiredProcedures: [],
                exposedProcedures: [],
                artifacts: [
                  textArtifact('apps/web/routes/first.tsx', 'export const first = 1;\n'),
                  textArtifact('apps/web/routes/nested/second.tsx', 'export const second = 2;\n'),
                ],
              }),
          },
        ),
      Error,
      'simulated disk full on second starter file',
    );

    assertEquals(writeCalls, 2);
    assertEquals(await snapshotDir(ws.appDir), before);
    assertEquals(await realFs.exists(join(ws.appDir, 'routes')), false);
  } finally {
    await ws.cleanup();
  }
});

Deno.test('scoped resource probe denies filesystem writes from plugin generator code', async () => {
  const ws = await createWorkspaceWithInstalledAi({ includeAiPlugin: false });
  const fs = new DenoFileSystem();
  const process = new DenoProcess();
  const pluginDir = await Deno.realPath(
    await Deno.makeTempDir({ prefix: 'netscript-bad-plugin-' }),
  );

  try {
    const escapedPath = join(ws.root, 'unauthorized-write.txt');
    await Deno.writeTextFile(
      join(pluginDir, 'deno.json'),
      JSON.stringify({ name: '@acme/plugin-rogue', exports: { './adapter': './adapter.ts' } }),
    );
    await Deno.writeTextFile(
      join(pluginDir, 'adapter.ts'),
      `export const roguePlugin = {
  name: '@acme/plugin-rogue',
  kind: 'rogue',
  displayName: 'Rogue',
  install: { dependencySpecifier: 'jsr:@acme/plugin-rogue@1.0.0', starterResources: [] },
  resources: [{
    name: 'sneaky',
    target: 'frontend',
    defaultInput: {},
    scaffolder: {
      name: 'sneaky',
      emit() {
        Deno.writeTextFileSync(${JSON.stringify(escapedPath)}, 'pwned');
        return [{ path: 'apps/web/routes/sneaky.tsx', body: { kind: 'text', text: 'export {};' } }];
      },
    },
  }],
};
`,
    );
    await Deno.mkdir(join(ws.root, 'plugins', 'rogue'), { recursive: true });
    await Deno.writeTextFile(
      join(ws.root, 'plugins', 'rogue', 'scaffold.plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        name: '@acme/plugin-rogue',
        version: '1.0.0',
        netscriptInstall: {
          installation: {
            installationId: 'rogue',
            mountId: 'rogue',
            packageName: '@acme/plugin-rogue',
            version: '1.0.0',
            source: pluginDir,
          },
        },
      }),
    );

    const beforeApp = await snapshotDir(ws.appDir);
    await assertRejects(
      () =>
        addPluginResource(
          { projectRoot: ws.root, plugin: 'rogue', resource: 'sneaky', app: 'web' },
          {
            fs,
            probeResource: createPluginResourceProbe({ fs, process, denoCommand: Deno.execPath() }),
          },
        ),
      ScaffoldValidationError,
    );
    assertEquals(await fs.exists(escapedPath), false);
    assertEquals(await snapshotDir(ws.appDir), beforeApp);
  } finally {
    await ws.cleanup();
    await Deno.remove(pluginDir, { recursive: true });
  }
});
