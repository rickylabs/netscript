import { assert, assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';
import { join } from 'jsr:@std/path@^1';
import { FRESH_UI_A2UI_CATALOG_ID } from '@netscript/fresh-ui/a2ui';
import {
  APP_TOKEN_FILES,
  GUEST_TOKEN_FILES,
  MCP_UI_STYLE_VARIABLE_KEYS,
} from '@netscript/fresh-ui/token-config';
import { DenoFileSystem } from '../../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { MemoryFileSystemAdapter } from '../../../../../kernel/adapters/scaffold/memory-fs.ts';
import { FreshUiTokenEngine } from '../../../../../kernel/adapters/tokens/fresh-ui-token-engine.ts';
import { createTokensCommand } from '../../../tokens/tokens-group.ts';
import { createUiAddCommand } from '../../add/add-ui-command.ts';
import { createUiCatalogCommand } from './catalog-ui-command.ts';

Deno.test('netscript ui:add a2ui and mcp-apps install copy-owned islands and optional routes + two-origin sandbox config', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace/apps/web';
  await fs.writeFile(`${root}/deno.json`, '{"imports":{}}\n');
  await fs.createDir(`${root}/routes`);

  const output: string[] = [];
  const command = createUiAddCommand({
    installDependencies: { fs },
    resolveUiAppRoot: () => Promise.resolve(root),
    print: (message) => output.push(message),
  });

  await command.parse(['a2ui', '--routes', '--json']);
  assertEquals(await fs.exists(`${root}/islands/ui/A2uiSurfaceIsland.tsx`), true);
  assertEquals(await fs.exists(`${root}/components/ui/tool-approval-card.tsx`), true);
  assertEquals(await fs.exists(`${root}/components/ui/flow-diagram.tsx`), true);
  assertEquals(await fs.exists(`${root}/routes/api/a2ui/action.ts`), true);
  const actionRoute = await fs.readFile(`${root}/routes/api/a2ui/action.ts`);
  assertStringIncludes(actionRoute, 'createA2uiActionHandler');
  assertStringIncludes(actionRoute, 'createInMemoryApprovalIntentStore');

  await command.parse([
    'mcp-apps',
    '--routes',
    '--sandbox-origin',
    'http://127.0.0.1:9788',
    '--host-origin',
    'http://127.0.0.1:5173',
  ]);
  assertEquals(await fs.exists(`${root}/islands/ui/McpAppFrameIsland.tsx`), true);
  assertEquals(await fs.exists(`${root}/islands/ui/McpUiWidget.tsx`), true);
  assertEquals(await fs.exists(`${root}/routes/api/mcp-apps/call.ts`), true);
  assertEquals(await fs.exists(`${root}/routes/mcp-sandbox.ts`), true);
  assertEquals(await fs.exists(`${root}/mcp-sandbox.server.ts`), true);
  const sandboxConfig = JSON.parse(await fs.readFile(`${root}/mcp-sandbox.config.json`));
  assertEquals(sandboxConfig.mode, 'proxy');
  assertEquals(sandboxConfig.sandboxOrigin, 'http://127.0.0.1:9788');
  assertEquals(sandboxConfig.proxyUrl, 'http://127.0.0.1:9788/mcp-sandbox');
  assertEquals(sandboxConfig.allowedHostOrigins, ['http://127.0.0.1:5173']);

  const lock = JSON.parse(await fs.readFile(`${root}/fresh-ui.lock.json`));
  assert(
    Boolean(lock.items['a2ui-surface']),
    'Expected a2ui-surface tracked in fresh-ui.lock.json',
  );
  assert(
    Boolean(lock.items['mcp-app-frame']),
    'Expected mcp-app-frame tracked in fresh-ui.lock.json',
  );
  assert(
    Boolean(lock.items['tool-approval-card']),
    'Expected tool-approval-card tracked in fresh-ui.lock.json',
  );
  assert(
    Boolean(lock.items['flow-diagram']),
    'Expected flow-diagram tracked in fresh-ui.lock.json',
  );

  // Same-origin host and sandbox must fail closed.
  await assertRejects(
    () =>
      command.throwErrors().parse([
        'mcp-apps',
        '--routes',
        '--sandbox-origin',
        'http://127.0.0.1:5173',
        '--host-origin',
        'http://127.0.0.1:5173',
      ]),
    Error,
    'distinct host and sandbox origins',
  );
});

Deno.test('netscript tokens build emits guest-tokens.css and 76-key mcp-ui-styles.json and omits UI files under --api-only / --headless', async () => {
  const fs = new MemoryFileSystemAdapter();
  const appRoot = '/workspace/apps/dashboard';
  await fs.writeFile(`${appRoot}/deno.json`, '{}');
  await fs.createDir(`${appRoot}/routes`);

  const logs: string[] = [];
  const tokenEngine = new FreshUiTokenEngine();
  const command = createTokensCommand({
    fs,
    tokenEngine,
    resolveUiAppRoot: () => Promise.resolve(appRoot),
    print: (message) => logs.push(message),
  });

  await command.parse(['build', '--preset', 'studio-utility']);
  for (const name of [...APP_TOKEN_FILES, ...GUEST_TOKEN_FILES]) {
    assertEquals(
      await fs.exists(`${appRoot}/assets/${name}`),
      true,
      `Expected generated token file assets/${name}`,
    );
  }
  const guestCss = await fs.readFile(`${appRoot}/assets/guest-tokens.css`);
  assertStringIncludes(guestCss, '--ns-bg');
  const mcpStyles = JSON.parse(await fs.readFile(`${appRoot}/assets/mcp-ui-styles.json`));
  const presetStyles = mcpStyles.presets['studio-utility'];
  assertEquals(Object.keys(presetStyles.light).length, MCP_UI_STYLE_VARIABLE_KEYS.length);
  assertEquals(Object.keys(presetStyles.dark).length, MCP_UI_STYLE_VARIABLE_KEYS.length);
  assertEquals(MCP_UI_STYLE_VARIABLE_KEYS.length, 76);

  // --api-only omits all UI token files even when no Fresh app exists.
  const apiFs = new MemoryFileSystemAdapter();
  const apiLogs: string[] = [];
  const apiCommand = createTokensCommand({
    fs: apiFs,
    tokenEngine,
    resolveUiAppRoot: () =>
      Promise.reject(new Error('Should not resolve Fresh app for --api-only')),
    print: (message) => apiLogs.push(message),
  });
  await apiCommand.parse(['build', '--api-only']);
  assertEquals(apiFs.getFiles().size, 0);
  assertStringIncludes(apiLogs[0] ?? '', 'Skipped UI token build');

  // --headless and deno.json netscript.apiOnly also omit UI token files cleanly.
  const headlessLogs: string[] = [];
  const headlessFs = new MemoryFileSystemAdapter();
  await headlessFs.writeFile(
    '/workspace/api/deno.json',
    JSON.stringify({ netscript: { apiOnly: true } }),
  );
  const headlessCommand = createTokensCommand({
    fs: headlessFs,
    tokenEngine,
    resolveUiAppRoot: () => Promise.resolve('/workspace/api'),
    print: (message) => headlessLogs.push(message),
  });
  await headlessCommand.parse(['build']);
  assertEquals(await headlessFs.exists('/workspace/api/assets/tokens.css'), false);
  assertEquals(await headlessFs.exists('/workspace/api/assets/guest-tokens.css'), false);
  assertStringIncludes(headlessLogs[0] ?? '', 'Skipped UI token build');
});

Deno.test('netscript ui:catalog generates deterministic catalog.json and typed macro builders from contracts + lock + appContracts', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-ui-catalog-test-' });
  const fs = new DenoFileSystem();
  try {
    await Deno.writeTextFile(join(dir, 'deno.json'), '{"imports":{}}\n');
    await Deno.mkdir(join(dir, 'routes'), { recursive: true });

    // Install two contracted components so fresh-ui.lock.json filters the catalog deterministically.
    const addCommand = createUiAddCommand({
      installDependencies: { fs },
      resolveUiAppRoot: () => Promise.resolve(dir),
      print: () => {},
    });
    await addCommand.parse(['alert']);
    await addCommand.parse(['badge']);

    await Deno.mkdir(join(dir, 'ai'), { recursive: true });
    await Deno.writeTextFile(
      join(dir, 'ai/app-contracts.json'),
      JSON.stringify([
        {
          name: 'deployment-timeline',
          specId: 'APP1',
          category: 'Operations',
          priority: 'P1',
          shipped: true,
          props: {
            title: { kind: 'text', required: true },
            tone: { kind: 'enum', values: ['neutral', 'warning', 'danger'] },
            items: { kind: 'collection' },
          },
          parts: [{ name: 'root' }],
          attributes: {},
          booleans: [],
          slots: [],
          apg: 'native HTML',
          keyboard: [],
          tokenRoles: ['surface', 'border', 'fg'],
          notes: [],
        },
      ]),
    );

    const outLines: string[] = [];
    const catalogCommand = createUiCatalogCommand({
      fs,
      resolveUiAppRoot: () => Promise.resolve(dir),
      print: (message) => outLines.push(message),
    });

    await catalogCommand.parse([
      '--out',
      'ai/catalogs/app.a2ui-catalog.json',
      '--builders',
      'ai/catalogs/builders.generated.ts',
      '--app-contracts',
      'ai/app-contracts.json',
      '--json',
    ]);

    const summary = JSON.parse(outLines[0] ?? '{}');
    assertEquals(summary.catalogId, FRESH_UI_A2UI_CATALOG_ID);
    assertEquals(summary.lockFiltered, true);
    assertEquals(summary.appContractCount, 1);
    assert(summary.components.includes('Alert'));
    assert(summary.components.includes('Badge'));
    assert(summary.components.includes('DeploymentTimeline'));

    const catalogJson = JSON.parse(
      await Deno.readTextFile(join(dir, 'ai/catalogs/app.a2ui-catalog.json')),
    );
    assertEquals(catalogJson.catalogId, FRESH_UI_A2UI_CATALOG_ID);
    assertEquals(catalogJson.components.DeploymentTimeline.specId, 'APP1');
    assertEquals(catalogJson.components.DeploymentTimeline.tokenRoles, ['surface', 'border', 'fg']);
    assertEquals(
      catalogJson.components.DeploymentTimeline.properties.tone.enum,
      ['neutral', 'warning', 'danger'],
    );
    assert(typeof catalogJson.components.Alert.specId === 'string');
    assert(Array.isArray(catalogJson.components.Alert.tokenRoles));

    const buildersSource = await Deno.readTextFile(
      join(dir, 'ai/catalogs/builders.generated.ts'),
    );
    assertStringIncludes(buildersSource, 'export const APP_A2UI_CATALOG_ID');
    assertStringIncludes(buildersSource, 'export interface DeploymentTimelineMacroProps');
    assertStringIncludes(buildersSource, '"neutral" | "warning" | "danger"');
    assertStringIncludes(
      buildersSource,
      'readonly DeploymentTimeline: (props: DeploymentTimelineMacroProps) => A2uiBuilderNode;',
    );
    assertStringIncludes(buildersSource, 'export const appA2uiComponents');

    // --check passes cleanly when unchanged, and fails when drifted.
    await catalogCommand.parse([
      '--out',
      'ai/catalogs/app.a2ui-catalog.json',
      '--builders',
      'ai/catalogs/builders.generated.ts',
      '--app-contracts',
      'ai/app-contracts.json',
      '--check',
    ]);

    await Deno.writeTextFile(join(dir, 'ai/catalogs/app.a2ui-catalog.json'), '{}\n');
    await assertRejects(
      () =>
        catalogCommand.throwErrors().parse([
          '--out',
          'ai/catalogs/app.a2ui-catalog.json',
          '--builders',
          'ai/catalogs/builders.generated.ts',
          '--app-contracts',
          'ai/app-contracts.json',
          '--check',
        ]),
      Error,
      'Stale A2UI catalog artifacts',
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
