import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertThrows,
} from 'jsr:@std/assert@^1';
import { defineMeta, oc } from '@orpc/contract';
import { accessMeta, baseContract, policyMeta, routeMeta } from '@netscript/contracts';
import {
  getMcpMeta,
  mcpMeta,
  type NetScriptMcpIcon,
  type NetScriptMcpMeta,
  type NetScriptMcpMetaPlugin,
  type NetScriptMcpProcedureCarrier,
  type NetScriptMcpToolAnnotations,
  type NetScriptMcpUiToolMeta,
  type NetScriptMcpUiToolVisibility,
} from '@netscript/contracts/mcp';

const ALLOWED_CONTRACTS_SRC_PREFIX = new URL('../src/', import.meta.url).href;

const EXPECTED_MCP_EXPORTS = [
  'NetScriptA2uiResourceDescriptor',
  'NetScriptA2uiResourceInput',
  'NetScriptMcpIcon',
  'NetScriptMcpMeta',
  'NetScriptMcpMetaPlugin',
  'NetScriptMcpProcedureCarrier',
  'NetScriptMcpToolAnnotations',
  'NetScriptMcpUiResourceCsp',
  'NetScriptMcpUiResourceDescriptor',
  'NetScriptMcpUiResourceInput',
  'NetScriptMcpUiResourceMeta',
  'NetScriptMcpUiResourcePermissions',
  'NetScriptMcpUiToolMeta',
  'NetScriptMcpUiToolVisibility',
  'defineA2uiResource',
  'defineMcpUiResource',
  'getMcpMeta',
  'mcpMeta',
];

function isAllowedBrowserGraphUrl(url: string, allowedPrefixes: readonly string[]): boolean {
  return url.startsWith('file:') && allowedPrefixes.some((prefix) => url.startsWith(prefix));
}

function findDisallowedGraphEntries(
  infoJson: unknown,
  allowedPrefixes: readonly string[],
): string[] {
  const disallowed = new Set<string>();
  if (typeof infoJson !== 'object' || infoJson === null) {
    return ['invalid deno info JSON'];
  }
  const modules = (infoJson as { modules?: unknown }).modules;
  if (!Array.isArray(modules) || modules.length === 0) {
    return ['deno info JSON returned no modules'];
  }
  for (const mod of modules) {
    if (typeof mod !== 'object' || mod === null) continue;
    const modRecord = mod as {
      specifier?: unknown;
      error?: unknown;
      dependencies?: unknown;
    };
    if (typeof modRecord.specifier === 'string') {
      if (!isAllowedBrowserGraphUrl(modRecord.specifier, allowedPrefixes)) {
        disallowed.add(modRecord.specifier);
      }
    }
    if (typeof modRecord.error === 'string') {
      disallowed.add(
        `module-error(${String(modRecord.specifier ?? 'unknown')}): ${modRecord.error}`,
      );
    }
    if (!Array.isArray(modRecord.dependencies)) continue;
    for (const dep of modRecord.dependencies) {
      if (typeof dep !== 'object' || dep === null) continue;
      const depRecord = dep as {
        specifier?: unknown;
        code?: { specifier?: unknown; error?: unknown };
        type?: { specifier?: unknown; error?: unknown };
      };
      const rawSpecifier = typeof depRecord.specifier === 'string'
        ? depRecord.specifier
        : 'unknown';
      for (const edge of [depRecord.code, depRecord.type]) {
        if (!edge) continue;
        if (typeof edge.specifier === 'string') {
          if (!isAllowedBrowserGraphUrl(edge.specifier, allowedPrefixes)) {
            disallowed.add(edge.specifier);
          }
        }
        if (typeof edge.error === 'string') {
          disallowed.add(`unresolved(${rawSpecifier}): ${edge.error}`);
        }
      }
    }
  }
  return [...disallowed].sort();
}

function collectExportedSymbolNames(docJson: unknown): string[] {
  const names = new Set<string>();
  const nodes = (docJson as { nodes?: unknown })?.nodes;
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      if (typeof node !== 'object' || node === null) continue;
      const record = node as { name?: unknown; kind?: unknown; declarationKind?: unknown };
      if (
        typeof record.name === 'string' &&
        record.kind !== 'moduleDoc' &&
        record.declarationKind === 'export'
      ) {
        names.add(record.name);
      }
    }
  } else if (typeof nodes === 'object' && nodes !== null) {
    for (const entry of Object.values(nodes as Record<string, unknown>)) {
      if (typeof entry !== 'object' || entry === null) continue;
      const symbols = (entry as { symbols?: unknown }).symbols;
      if (!Array.isArray(symbols)) continue;
      for (const symbol of symbols) {
        if (typeof symbol !== 'object' || symbol === null) continue;
        const symRecord = symbol as { name?: unknown; declarations?: unknown };
        if (typeof symRecord.name !== 'string' || !Array.isArray(symRecord.declarations)) {
          continue;
        }
        const isExported = symRecord.declarations.some(
          (decl) =>
            typeof decl === 'object' &&
            decl !== null &&
            (decl as { declarationKind?: unknown }).declarationKind === 'export',
        );
        if (isExported) {
          names.add(symRecord.name);
        }
      }
    }
  }
  return [...names].sort();
}

Deno.test('mcpMeta: attaches fail-closed metadata while preserving sibling access and policy', () => {
  const annotations: NetScriptMcpToolAnnotations = {
    title: 'Get Order',
    readOnlyHint: true,
    destructiveHint: false,
  };
  const icons: readonly NetScriptMcpIcon[] = [
    { src: 'https://cdn.example.com/order.svg', mimeType: 'image/svg+xml', sizes: ['32x32'] },
  ];
  const route = baseContract
    .meta(routeMeta({ method: 'GET', path: '/orders/{id}' }))
    .meta(
      accessMeta({
        authentication: 'required',
        authorization: { scopes: ['orders:read'] },
      }),
      policyMeta({ cache: 'force-cache' }),
    )
    .meta(mcpMeta({
      enabled: true,
      name: 'orders_get',
      title: 'Fetch Order',
      description: 'Fetch an order by ID',
      annotations,
      icons,
      _meta: { category: 'commerce' },
      maxResultBytes: 32_768,
      maxProgressEvents: 16,
      allowDeprecated: false,
    }));

  assertEquals(getMcpMeta(route), {
    enabled: true,
    name: 'orders_get',
    title: 'Fetch Order',
    description: 'Fetch an order by ID',
    annotations: {
      title: 'Get Order',
      readOnlyHint: true,
      destructiveHint: false,
    },
    icons: [
      { src: 'https://cdn.example.com/order.svg', mimeType: 'image/svg+xml', sizes: ['32x32'] },
    ],
    _meta: { category: 'commerce' },
    maxResultBytes: 32_768,
    maxProgressEvents: 16,
    allowDeprecated: false,
  });

  assertEquals(route['~orpc'].meta.access, {
    authentication: 'required',
    authorization: { scopes: ['orders:read'] },
  });
  assertEquals(route['~orpc'].meta.policy, { cache: 'force-cache' });
});

Deno.test('mcpMeta: repeated call replaces prior metadata wholesale and clears earlier limits', () => {
  const first = baseContract
    .meta(routeMeta({ method: 'POST', path: '/orders/export' }))
    .meta(
      accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }),
      policyMeta({ cache: 'no-store' }),
    )
    .meta(mcpMeta({
      enabled: true,
      name: 'orders_export_v1',
      title: 'Export Orders',
      description: 'Original description',
      annotations: { destructiveHint: true, idempotentHint: false },
      icons: [{ src: 'https://cdn.example.com/export.svg', sizes: ['24x24'] }],
      _meta: { tier: 'legacy' },
      maxResultBytes: 16_384,
      maxProgressEvents: 10,
      allowDeprecated: true,
    }));

  const replacedEnabled = first.meta(mcpMeta({ enabled: true }));
  const replacedMeta = getMcpMeta(replacedEnabled);
  assertEquals(replacedMeta, { enabled: true });
  assertEquals(replacedMeta?.name, undefined);
  assertEquals(replacedMeta?.title, undefined);
  assertEquals(replacedMeta?.description, undefined);
  assertEquals(replacedMeta?.annotations, undefined);
  assertEquals(replacedMeta?.icons, undefined);
  assertEquals(replacedMeta?._meta, undefined);
  assertEquals(replacedMeta?.maxResultBytes, undefined);
  assertEquals(replacedMeta?.maxProgressEvents, undefined);
  assertEquals(replacedMeta?.allowDeprecated, undefined);
  assertEquals(Object.keys(replacedMeta ?? {}), ['enabled']);
  assertEquals(replacedEnabled['~orpc'].meta.access, {
    authentication: 'required',
    authorization: { scopes: ['orders:read'] },
  });
  assertEquals(replacedEnabled['~orpc'].meta.policy, { cache: 'no-store' });

  const replacedDisabled = first.meta(mcpMeta({ enabled: false }));
  assertEquals(getMcpMeta(replacedDisabled), { enabled: false });
  assertEquals(Object.keys(getMcpMeta(replacedDisabled) ?? {}), ['enabled']);
});

Deno.test('mcpMeta({ ui }): lowers tool ui into _meta.ui and legacy _meta["ui/resourceUri"] with default visibility', () => {
  const route = baseContract
    .meta(routeMeta({ method: 'GET', path: '/whiteboards/{id}' }))
    .meta(mcpMeta({
      enabled: true,
      name: 'whiteboard_open',
      _meta: { category: 'canvas' },
      ui: { resourceUri: 'ui://acme-whiteboard/editor' },
    }));

  assertEquals(getMcpMeta(route), {
    enabled: true,
    name: 'whiteboard_open',
    ui: {
      resourceUri: 'ui://acme-whiteboard/editor',
      visibility: ['model', 'app'],
    },
    _meta: {
      category: 'canvas',
      ui: {
        resourceUri: 'ui://acme-whiteboard/editor',
        visibility: ['model', 'app'],
      },
      'ui/resourceUri': 'ui://acme-whiteboard/editor',
    },
  });
});

Deno.test('mcpMeta({ ui }): supports app-only visibility, deduplication, mutation isolation, and wholesale replace', () => {
  const mutableVisibility: NetScriptMcpUiToolVisibility[] = ['app', 'app'];
  const first = baseContract
    .meta(routeMeta({ method: 'POST', path: '/whiteboards/{id}/nodes' }))
    .meta(mcpMeta({
      enabled: true,
      ui: {
        resourceUri: 'ui://acme-whiteboard/editor',
        visibility: mutableVisibility,
      },
    }));

  mutableVisibility.push('model');

  assertEquals(getMcpMeta(first), {
    enabled: true,
    ui: {
      resourceUri: 'ui://acme-whiteboard/editor',
      visibility: ['app'],
    },
    _meta: {
      ui: {
        resourceUri: 'ui://acme-whiteboard/editor',
        visibility: ['app'],
      },
      'ui/resourceUri': 'ui://acme-whiteboard/editor',
    },
  });

  // Visibility-only tool (no resourceUri) lowers cleanly without an empty resourceUri or legacy key.
  const visibilityOnly = first.meta(mcpMeta({
    enabled: true,
    ui: { visibility: ['app'] },
  }));
  assertEquals(getMcpMeta(visibilityOnly), {
    enabled: true,
    ui: { visibility: ['app'] },
    _meta: { ui: { visibility: ['app'] } },
  });
  assertEquals(Object.keys(getMcpMeta(visibilityOnly)?.ui ?? {}), ['visibility']);
  assertEquals(Object.keys(getMcpMeta(visibilityOnly)?._meta ?? {}), ['ui']);

  // Wholesale replace without ui clears ui, lowered _meta.ui, and legacy _meta['ui/resourceUri'].
  const cleared = first.meta(mcpMeta({ enabled: true }));
  assertEquals(getMcpMeta(cleared), { enabled: true });
  assertEquals(getMcpMeta(cleared)?.ui, undefined);
  assertEquals(getMcpMeta(cleared)?._meta, undefined);
});

Deno.test('mcpMeta({ ui }): rejects invalid URIs, empty/invalid visibility, resource-only keys, and conflicting _meta.ui', () => {
  for (
    const badUri of [
      'https://example.com/app',
      'a2ui://acme/draft',
      'ui://',
      'ui:///',
      'ui://%20',
      'ui://acme/%20',
      'ui://acme/editor#frag',
      'ui://acme/editor?q=1',
      'ui://acme/../secret',
      'ui://acme//editor',
      'ui://acme/',
      'ui://acme/has space',
      '',
    ]
  ) {
    assertThrows(
      () => mcpMeta({ enabled: true, ui: { resourceUri: badUri } }),
      TypeError,
      'ui://',
    );
  }

  assertThrows(
    () => mcpMeta({ enabled: true, ui: { visibility: [] } }),
    TypeError,
    'at least one',
  );
  assertThrows(
    () =>
      mcpMeta({
        enabled: true,
        ui: { visibility: ['both' as unknown as NetScriptMcpUiToolVisibility] },
      }),
    TypeError,
    'visibility',
  );
  assertThrows(
    () =>
      mcpMeta({
        enabled: true,
        ui: { visibility: 'app' as unknown as readonly NetScriptMcpUiToolVisibility[] },
      }),
    TypeError,
    'visibility',
  );

  // Security/rendering fields belong exclusively on defineMcpUiResource(...), whether passed via
  // `ui` or smuggled via `_meta.ui`.
  const forbiddenCases: readonly Record<string, unknown>[] = [
    { resourceUri: 'ui://acme/editor', csp: { connectDomains: ['https://api.example.com'] } },
    { resourceUri: 'ui://acme/editor', permissions: { clipboardWrite: true } },
    { resourceUri: 'ui://acme/editor', prefersBorder: true },
    { resourceUri: 'ui://acme/editor', domain: 'sandbox.example.com' },
  ];
  for (const invalidUi of forbiddenCases) {
    assertThrows(
      () => mcpMeta({ enabled: true, ui: invalidUi as NetScriptMcpUiToolMeta }),
      TypeError,
      'defineMcpUiResource',
    );
    assertThrows(
      () => mcpMeta({ enabled: true, _meta: { ui: invalidUi } }),
      TypeError,
      'defineMcpUiResource',
    );
  }

  // Declaring both `ui` and `_meta.ui` (or both `ui.resourceUri` and `_meta['ui/resourceUri']`)
  // throws instead of silently overwriting caller metadata.
  assertThrows(
    () =>
      mcpMeta({
        enabled: true,
        ui: { visibility: ['app'] },
        _meta: { ui: { visibility: ['model'] } },
      }),
    TypeError,
    '_meta.ui',
  );
  assertThrows(
    () =>
      mcpMeta({
        enabled: true,
        ui: { resourceUri: 'ui://acme/editor' },
        _meta: { 'ui/resourceUri': 'ui://acme/other' },
      }),
    TypeError,
    'ui/resourceUri',
  );
});

Deno.test('mcpMeta: isolates stored metadata from caller object mutations', () => {
  const mutableAnnotations = { readOnlyHint: true };
  const mutableSizes = ['32x32'];
  const mutableIcons = [{ src: 'https://cdn.example.com/a.svg', sizes: mutableSizes }];
  const mutableExtension: Record<string, unknown> = { group: 'billing' };

  const route = baseContract.meta(mcpMeta({
    enabled: true,
    annotations: mutableAnnotations,
    icons: mutableIcons,
    _meta: mutableExtension,
  }));

  mutableAnnotations.readOnlyHint = false;
  mutableSizes.push('64x64');
  mutableIcons.push({ src: 'https://cdn.example.com/b.svg', sizes: ['16x16'] });
  mutableExtension['group'] = 'mutated';

  assertEquals(getMcpMeta(route), {
    enabled: true,
    annotations: { readOnlyHint: true },
    icons: [{ src: 'https://cdn.example.com/a.svg', sizes: ['32x32'] }],
    _meta: { group: 'billing' },
  });
});

Deno.test('getMcpMeta: returns undefined for unmarked or malformed procedure carriers', () => {
  assertEquals(getMcpMeta(baseContract), undefined);

  const missingMetaCarrier: NetScriptMcpProcedureCarrier = { '~orpc': {} };
  assertEquals(getMcpMeta(missingMetaCarrier), undefined);

  const malformedCarriers: readonly NetScriptMcpProcedureCarrier[] = [
    { '~orpc': { meta: { mcp: null } } },
    { '~orpc': { meta: { mcp: true } } },
    { '~orpc': { meta: { mcp: [] } } },
    { '~orpc': { meta: { mcp: { name: 'missing-enabled' } } } },
    { '~orpc': { meta: { mcp: { enabled: 'true' } } } },
  ];

  for (const carrier of malformedCarriers) {
    assertEquals(getMcpMeta(carrier), undefined);
  }

  // Procedures whose custom meta type does not declare an `mcp` key must still be accepted.
  const [tags] = defineMeta('tags', (value: string[]) => value);
  const customTaggedRoute = oc.meta(tags(['x']));
  const customTaggedMcp: NetScriptMcpMeta | undefined = getMcpMeta(customTaggedRoute);
  assertEquals(customTaggedMcp, undefined);
});

Deno.test('NetScriptMcpMetaPlugin: structural replace contract aligns with mcpMeta shape', () => {
  const plugin: NetScriptMcpMetaPlugin = mcpMeta({ enabled: true, name: 'orders_list' });
  const applied = plugin.init({
    access: { authentication: 'required' },
    mcp: { enabled: true, maxResultBytes: 1024 } satisfies NetScriptMcpMeta,
  });
  assertEquals(applied, {
    access: { authentication: 'required' },
    mcp: { enabled: true, name: 'orders_list' },
    '~mcp/tool': { name: 'orders_list' },
  });
  const cleared = mcpMeta({ enabled: false }).init(applied);
  assertEquals(Object.hasOwn(cleared, '~mcp/tool'), false);
  assertEquals(cleared.access, applied.access);
});

Deno.test('mcpMeta exposes only tool fields in the upstream projection', () => {
  const publicFields = {
    name: 'search',
    title: 'Search',
    description: 'Find a record',
    annotations: { readOnlyHint: true },
    icons: [{ src: 'https://example.org/icon.png' }],
    _meta: { category: 'catalog' },
  };
  const plugin = mcpMeta({
    ...publicFields,
    enabled: true,
    maxResultBytes: 99,
    maxProgressEvents: 2,
    allowDeprecated: true,
  });
  assertEquals(plugin.init({ '~mcp/tool': { stale: true } })['~mcp/tool'], publicFields);
});

Deno.test('contracts/mcp: deno info graph stays strictly inside packages/contracts/src/ and rejects external or server imports', async () => {
  const entrypoint = new URL('../src/mcp/mod.ts', import.meta.url).href;
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--no-lock', '--json', entrypoint],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stderr = new TextDecoder().decode(output.stderr);
  assertEquals(output.code, 0, stderr);

  const infoJson: unknown = JSON.parse(new TextDecoder().decode(output.stdout));
  const disallowed = findDisallowedGraphEntries(infoJson, [ALLOWED_CONTRACTS_SRC_PREFIX]);
  assertEquals(
    disallowed,
    [],
    `./mcp graph escaped ${ALLOWED_CONTRACTS_SRC_PREFIX}: ${disallowed.join(', ')}`,
  );

  // Negative controls: Node server imports, workspace server type-only imports, and Deno runtime
  // JSR imports must all fail the strict packages/contracts/src/ allowlist.
  const tempDir = await Deno.makeTempDir({ prefix: 'netscript-contracts-mcp-graph-' });
  const tempPrefix = new URL(`file://${tempDir}/`).href;
  try {
    const cases: readonly { readonly name: string; readonly importLine: string }[] = [
      {
        name: 'node:async_hooks',
        importLine:
          `import { AsyncLocalStorage } from 'node:async_hooks';\nexport const als = new AsyncLocalStorage<string>();`,
      },
      {
        name: '@netscript/service (type-only)',
        importLine: `import type {} from '@netscript/service';`,
      },
      {
        name: 'jsr:@std/http@^1/file-server',
        importLine: `import 'jsr:@std/http@^1/file-server';`,
      },
    ];

    for (const [index, testCase] of cases.entries()) {
      const fixturePath = `${tempDir}/negative-${index}.ts`;
      await Deno.writeTextFile(
        fixturePath,
        [
          testCase.importLine,
          `import { mcpMeta } from '${entrypoint}';`,
          `export const meta = mcpMeta({ enabled: true });`,
        ].join('\n'),
      );
      const negOutput = await new Deno.Command(Deno.execPath(), {
        args: ['info', '--no-lock', '--json', fixturePath],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(negOutput.code, 0, new TextDecoder().decode(negOutput.stderr));
      const negDisallowed = findDisallowedGraphEntries(
        JSON.parse(new TextDecoder().decode(negOutput.stdout)),
        [ALLOWED_CONTRACTS_SRC_PREFIX, tempPrefix],
      );
      assert(
        negDisallowed.length > 0,
        `expected allowlist to reject ${testCase.name}, but got 0 disallowed entries`,
      );
    }
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

Deno.test('contracts/mcp: isolatedDeclarations consumer passes under browser lib and Deno runtime API fails', async () => {
  const mcpEntrypoint = new URL('../src/mcp/mod.ts', import.meta.url).href;
  const tempDir = await Deno.makeTempDir({ prefix: 'netscript-contracts-mcp-iso-' });
  try {
    const configPath = `${tempDir}/deno.json`;
    const validConsumerPath = `${tempDir}/consumer.ts`;
    const invalidRuntimeConsumerPath = `${tempDir}/runtime-only.ts`;

    await Deno.writeTextFile(
      configPath,
      JSON.stringify({
        compilerOptions: {
          strict: true,
          isolatedDeclarations: true,
          lib: ['esnext', 'dom'],
        },
      }),
    );

    await Deno.writeTextFile(
      validConsumerPath,
      [
        `import {`,
        `  defineA2uiResource,`,
        `  defineMcpUiResource,`,
        `  getMcpMeta,`,
        `  mcpMeta,`,
        `  type NetScriptA2uiResourceDescriptor,`,
        `  type NetScriptA2uiResourceInput,`,
        `  type NetScriptMcpIcon,`,
        `  type NetScriptMcpMeta,`,
        `  type NetScriptMcpMetaPlugin,`,
        `  type NetScriptMcpProcedureCarrier,`,
        `  type NetScriptMcpToolAnnotations,`,
        `  type NetScriptMcpUiResourceCsp,`,
        `  type NetScriptMcpUiResourceDescriptor,`,
        `  type NetScriptMcpUiResourceInput,`,
        `  type NetScriptMcpUiResourceMeta,`,
        `  type NetScriptMcpUiResourcePermissions,`,
        `  type NetScriptMcpUiToolMeta,`,
        `  type NetScriptMcpUiToolVisibility,`,
        `} from '${mcpEntrypoint}';`,
        ``,
        `export const annotations: NetScriptMcpToolAnnotations = { readOnlyHint: true };`,
        `export const icon: NetScriptMcpIcon = { src: 'https://cdn.example.com/tool.svg' };`,
        `export const visibility: readonly NetScriptMcpUiToolVisibility[] = ['app'];`,
        `export const csp: NetScriptMcpUiResourceCsp = { connectDomains: ['https://api.example.com'] };`,
        `export const permissions: NetScriptMcpUiResourcePermissions = { clipboardWrite: {} };`,
        `export const uiMeta: NetScriptMcpUiResourceMeta = { csp, permissions, prefersBorder: true };`,
        `export const uiInput: NetScriptMcpUiResourceInput = { uri: 'ui://acme/editor', csp, permissions: { clipboardWrite: true }, prefersBorder: true };`,
        `export const uiResource: NetScriptMcpUiResourceDescriptor = defineMcpUiResource(uiInput);`,
        `export const a2uiInput: NetScriptA2uiResourceInput = { uri: 'a2ui://acme/preview', catalogIds: ['https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'] };`,
        `export const a2uiResource: NetScriptA2uiResourceDescriptor = defineA2uiResource(a2uiInput);`,
        `export const toolUi: NetScriptMcpUiToolMeta = { resourceUri: uiResource.uri, visibility };`,
        `export const config: NetScriptMcpMeta = { enabled: true, name: 'orders_get', annotations, icons: [icon], ui: toolUi };`,
        `export const applied: NetScriptMcpMetaPlugin = mcpMeta(config);`,
        `export const carrier: NetScriptMcpProcedureCarrier = { '~orpc': { meta: applied.init({}) } };`,
        `export const extracted: NetScriptMcpMeta | undefined = getMcpMeta(carrier);`,
        `export const plugin: NetScriptMcpMetaPlugin = applied;`,
      ].join('\n'),
    );

    const passResult = await new Deno.Command(Deno.execPath(), {
      args: ['check', '--no-lock', '--config', configPath, validConsumerPath],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      passResult.code,
      0,
      new TextDecoder().decode(passResult.stderr),
    );

    // Negative control: referencing a server-only Deno global under browser lib must fail.
    await Deno.writeTextFile(
      invalidRuntimeConsumerPath,
      [
        `import { mcpMeta } from '${mcpEntrypoint}';`,
        `export const envValue: string | undefined = Deno.env.get('NETSCRIPT_ENV');`,
        `export const meta = mcpMeta({ enabled: true });`,
      ].join('\n'),
    );

    const failResult = await new Deno.Command(Deno.execPath(), {
      args: ['check', '--no-lock', '--config', configPath, invalidRuntimeConsumerPath],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertNotEquals(
      failResult.code,
      0,
      'expected browser-lib isolatedDeclarations check to reject Deno server runtime reference',
    );
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

Deno.test('contracts/mcp: exports exactly 18 symbols (<= 20) and adds 0 exports to root mod.ts', async () => {
  const mcpEntrypoint = new URL('../src/mcp/mod.ts', import.meta.url).href;
  const rootEntrypoint = new URL('../mod.ts', import.meta.url).href;

  const mcpDoc = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--json', mcpEntrypoint],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(mcpDoc.code, 0, new TextDecoder().decode(mcpDoc.stderr));
  const mcpExports = collectExportedSymbolNames(
    JSON.parse(new TextDecoder().decode(mcpDoc.stdout)),
  );
  assertEquals(mcpExports, EXPECTED_MCP_EXPORTS);
  assert(mcpExports.length <= 20, `F-5 cap exceeded: ${mcpExports.length} > 20`);

  const rootDoc = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--json', rootEntrypoint],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(rootDoc.code, 0, new TextDecoder().decode(rootDoc.stderr));
  const rootExports = new Set(
    collectExportedSymbolNames(JSON.parse(new TextDecoder().decode(rootDoc.stdout))),
  );
  for (const symbol of EXPECTED_MCP_EXPORTS) {
    assertFalse(
      rootExports.has(symbol),
      `root @netscript/contracts mod.ts must not re-export ./mcp symbol ${symbol}`,
    );
  }
});
