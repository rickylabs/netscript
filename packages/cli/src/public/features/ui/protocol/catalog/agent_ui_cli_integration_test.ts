import { assert, assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';
import { fromFileUrl, join, toFileUrl } from 'jsr:@std/path@^1';
import { FRESH_UI_A2UI_CATALOG_ID } from '@netscript/fresh-ui/a2ui';
import {
  APP_TOKEN_FILES,
  GUEST_TOKEN_FILES,
  MCP_UI_STYLE_VARIABLE_KEYS,
} from '@netscript/fresh-ui/token-config';
import {
  createInMemoryMcpAppGrantStore,
  createMcpAppCallHandler,
  mintMcpAppInvocationGrant,
} from '@netscript/fresh/ai/sandbox';
import { invokeAuthorizedMcpTool } from '../../../../../../../fresh-ui/registry/islands/McpAppFrameIsland.tsx';
import { DenoGeneratedSourceFormatter } from '../../../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../../../../../kernel/adapters/runtime/process/deno-process.ts';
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
  assertEquals(await fs.exists(`${root}/assets/ui/a2ui-surface.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/button.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/progress.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/badge.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/checkbox.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/responsive-table.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/page-header.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/stats-grid.css`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/tool-call-card.css`), true);
  assertEquals(await fs.exists(`${root}/components/ui/tool-approval-card.tsx`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/tool-approval-card.css`), true);
  assertEquals(await fs.exists(`${root}/components/ui/flow-diagram.tsx`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/flow-diagram.css`), true);
  const a2uiCss = await fs.readFile(`${root}/assets/styles.css`);
  assertStringIncludes(a2uiCss, './ui/a2ui-surface.css');
  assertStringIncludes(a2uiCss, './ui/progress.css');
  assertStringIncludes(a2uiCss, './ui/checkbox.css');
  assertEquals(await fs.exists(`${root}/routes/api/a2ui/action.ts`), true);
  const actionRoute = await fs.readFile(`${root}/routes/api/a2ui/action.ts`);
  assertStringIncludes(actionRoute, 'createA2uiActionHandler');
  assertStringIncludes(actionRoute, 'createInMemoryApprovalIntentStore');

  // Standalone mcp-ui-widget install must also pull mcp-app-frame.css for its MCP Apps upgrade path
  const widgetFs = new MemoryFileSystemAdapter();
  await widgetFs.writeFile(`${root}/deno.json`, '{"imports":{}}\n');
  await widgetFs.createDir(`${root}/routes`);
  const widgetCmd = createUiAddCommand({
    installDependencies: { fs: widgetFs },
    resolveUiAppRoot: () => Promise.resolve(root),
    print: () => {},
  });
  await widgetCmd.parse(['mcp-ui-widget', '--json']);
  assertEquals(await widgetFs.exists(`${root}/assets/ui/mcp-app-frame.css`), true);
  const widgetCss = await widgetFs.readFile(`${root}/assets/styles.css`);
  assertStringIncludes(widgetCss, './ui/mcp-app-frame.css');

  await command.parse([
    'mcp-apps',
    '--routes',
    '--sandbox-origin',
    'http://127.0.0.1:9788',
    '--host-origin',
    'http://127.0.0.1:5173',
  ]);
  assertEquals(await fs.exists(`${root}/islands/ui/McpAppFrameIsland.tsx`), true);
  assertEquals(await fs.exists(`${root}/assets/ui/mcp-app-frame.css`), true);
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

  // Same-origin host and sandbox must fail closed BEFORE writing any files.
  const freshFs = new MemoryFileSystemAdapter();
  await freshFs.writeFile(`${root}/deno.json`, '{"imports":{}}\n');
  await freshFs.createDir(`${root}/routes`);
  const beforeFiles = new Map(freshFs.getFiles());
  const strictCommand = createUiAddCommand({
    installDependencies: { fs: freshFs },
    resolveUiAppRoot: () => Promise.resolve(root),
    print: () => {},
  });
  await assertRejects(
    () =>
      strictCommand.throwErrors().parse([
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
  assertEquals(freshFs.getFiles(), beforeFiles);
});

Deno.test('netscript tokens build emits guest-tokens.css and 76-key mcp-ui-styles.json and omits UI files under --api-only / --headless', async () => {
  const fs = new MemoryFileSystemAdapter();
  const appRoot = '/workspace/apps/dashboard';
  await fs.writeFile(`${appRoot}/deno.json`, '{}');
  await fs.createDir(`${appRoot}/routes`);

  const logs: string[] = [];
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  const tokenEngine = new FreshUiTokenEngine(formatter);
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
  const existingCss = await fs.readFile(`${appRoot}/assets/tokens.css`);
  const brand = await tokenEngine.generateBrandTheme({
    existingCss,
    preset: 'studio-utility',
    primary: '#a33b19',
    gray: 'sand',
    ground: 'paper',
    body: 'dm-sans',
    heading: 'instrument-sans',
  });
  // A generated project checks formatting immediately after setup, including the brand block.
  for (const sheet of [guestCss, existingCss, brand.css]) {
    assertEquals(await formatter.formatContent('tokens.css', sheet), sheet);
  }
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

Deno.test('scaffolded A2UI/MCP-Apps routes and generated catalog builders compile cleanly under deno check', async () => {
  const repoRoot = fromFileUrl(new URL('../../../../../../../../', import.meta.url));
  const dir = await Deno.makeTempDir({ prefix: 'netscript-agent-ui-typecheck-' });
  const fs = new DenoFileSystem();
  try {
    await Deno.mkdir(join(dir, 'routes'), { recursive: true });
    await Deno.writeTextFile(join(dir, 'deno.json'), '{"imports":{}}\n');

    const addCommand = createUiAddCommand({
      installDependencies: { fs },
      resolveUiAppRoot: () => Promise.resolve(dir),
      print: () => {},
    });
    await addCommand.parse(['a2ui', 'mcp-apps', '--routes']);

    const catalogCommand = createUiCatalogCommand({
      fs,
      resolveUiAppRoot: () => Promise.resolve(dir),
      print: () => {},
    });
    await catalogCommand.parse(['--all']);

    // Type-check every scaffolded route, server, and generated macro builder file directly
    // against the workspace import map & frozen lockfile (offline-safe, zero TS errors).
    const check = await new Deno.Command(Deno.execPath(), {
      cwd: repoRoot,
      args: [
        'check',
        '--config',
        join(repoRoot, 'deno.json'),
        '--lock',
        join(repoRoot, 'deno.lock'),
        '--frozen',
        '--unstable-kv',
        join(dir, 'routes/api/a2ui/action.ts'),
        join(dir, 'routes/api/mcp-apps/call.ts'),
        join(dir, 'routes/mcp-sandbox.ts'),
        join(dir, 'mcp-sandbox.server.ts'),
        join(dir, 'ai/catalogs/builders.generated.ts'),
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const stderr = new TextDecoder().decode(check.stderr);
    assertEquals(check.code, 0, `Scaffolded route/builder type-check failed:\n${stderr}`);

    // Verify routes/mcp-sandbox.ts refuses requests arriving on the host origin at runtime.
    const sandboxMod = await import(toFileUrl(join(dir, 'routes/mcp-sandbox.ts')).href);
    const sameOriginRes = await sandboxMod.handler.GET({
      req: new Request('http://127.0.0.1:5173/mcp-sandbox'),
    });
    assertEquals(sameOriginRes.status, 403);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('McpAppFrameIsland transport round-trips cleanly against createMcpAppCallHandler', async () => {
  const grants = createInMemoryMcpAppGrantStore();
  const grant = mintMcpAppInvocationGrant({
    principalId: 'user-1',
    tenantId: 'tenant-1',
    sessionId: 'session-1',
    surfaceId: 'surface-1',
    serverId: 'analytics',
    resourceUri: 'ui://analytics/chart',
    allowedTools: ['query_metrics'],
    ttlMs: 60_000,
  });
  await grants.issue(grant);

  const handler = createMcpAppCallHandler({
    grants,
    authorize: () => ({
      principalId: 'user-1',
      tenantId: 'tenant-1',
      sessionId: 'session-1',
    }),
    csrf: {
      allowedOrigins: ['https://app.acme.example'],
      verifyCsrfToken: (req: Request) => req.headers.get('x-csrf-token') === 'csrf-ok',
    },
    resolveClient: () => ({
      listTools: () =>
        Promise.resolve([{
          name: 'analytics__query_metrics',
          remoteName: 'query_metrics',
          serverId: 'analytics',
          _meta: { ui: { visibility: ['app', 'model'] } },
        }]),
      callTool: (remoteName, args) =>
        Promise.resolve({
          toolCallId: 'call-1',
          content: JSON.stringify({ remoteName, args, total: 42 }),
          state: 'complete',
        }),
    }),
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string'
      ? `https://app.acme.example${input.startsWith('/') ? input : `/${input}`}`
      : input instanceof URL
      ? input.href
      : input.url;
    const headers = new Headers(init?.headers);
    headers.set('origin', 'https://app.acme.example');
    return handler(new Request(url, { method: init?.method, headers, body: init?.body }));
  }) as typeof fetch;

  try {
    const okResult = await invokeAuthorizedMcpTool(
      '/api/mcp-apps/call',
      grant.grantId,
      { name: 'query_metrics', arguments: { window: '7d' } },
      'csrf-ok',
    );
    assertEquals(okResult.isError, undefined);
    assertEquals(okResult.content.length, 1);
    assertStringIncludes(String(okResult.content[0]?.text ?? ''), '"total":42');
    assertStringIncludes(String(okResult.content[0]?.text ?? ''), '"window":"7d"');

    // Ungranted tool fails closed (HTTP 403 -> isError: true).
    const deniedResult = await invokeAuthorizedMcpTool(
      '/api/mcp-apps/call',
      grant.grantId,
      { name: 'delete_everything', arguments: {} },
      'csrf-ok',
    );
    assertEquals(deniedResult.isError, true);
    assertStringIncludes(String(deniedResult.content[0]?.text ?? ''), '403');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
