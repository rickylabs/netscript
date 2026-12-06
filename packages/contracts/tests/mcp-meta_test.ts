import { assert, assertEquals, assertFalse, assertNotEquals } from 'jsr:@std/assert@^1';
import { baseContract } from '@netscript/contracts';
import {
  getMcpMeta,
  mcpMeta,
  type NetScriptMcpIcon,
  type NetScriptMcpMeta,
  type NetScriptMcpMetaPlugin,
  type NetScriptMcpProcedureCarrier,
  type NetScriptMcpToolAnnotations,
} from '@netscript/contracts/mcp';

const FORBIDDEN_SERVER_DEP_PATTERN =
  /(?:@orpc\/mcp|@orpc\/server|@orpc\/openapi|@modelcontextprotocol\/|^node:|@hono\/|hono)/;

const EXPECTED_MCP_EXPORTS = [
  'NetScriptMcpIcon',
  'NetScriptMcpMeta',
  'NetScriptMcpMetaPlugin',
  'NetScriptMcpProcedureCarrier',
  'NetScriptMcpToolAnnotations',
  'getMcpMeta',
  'mcpMeta',
];

function findForbiddenSpecifiers(specifiers: readonly string[]): string[] {
  return specifiers.filter((specifier) => FORBIDDEN_SERVER_DEP_PATTERN.test(specifier));
}

function collectGraphSpecifiers(infoJson: unknown): string[] {
  const specifiers: string[] = [];
  if (typeof infoJson !== 'object' || infoJson === null) return specifiers;
  const modules = (infoJson as { modules?: unknown }).modules;
  if (!Array.isArray(modules)) return specifiers;
  for (const mod of modules) {
    if (typeof mod !== 'object' || mod === null) continue;
    const specifier = (mod as { specifier?: unknown }).specifier;
    if (typeof specifier === 'string') specifiers.push(specifier);
    const deps = (mod as { dependencies?: unknown }).dependencies;
    if (Array.isArray(deps)) {
      for (const dep of deps) {
        if (typeof dep === 'object' && dep !== null) {
          const depSpec = (dep as { specifier?: unknown }).specifier;
          if (typeof depSpec === 'string') specifiers.push(depSpec);
        }
      }
    }
  }
  return specifiers;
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
    .route({ method: 'GET', path: '/orders/{id}' })
    .meta({
      access: {
        authentication: 'required',
        authorization: { scopes: ['orders:read'] },
      },
      policy: { cache: 'force-cache' },
    })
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
    .route({ method: 'POST', path: '/orders/export' })
    .meta({
      access: { authentication: 'required', authorization: { scopes: ['orders:read'] } },
      policy: { cache: 'no-store' },
    })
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
});

Deno.test('NetScriptMcpMetaPlugin: structural replace contract aligns with mcpMeta shape', () => {
  const plugin: NetScriptMcpMetaPlugin = {
    name: 'mcp',
    init(meta) {
      return { ...meta, ...mcpMeta({ enabled: true, name: 'orders_list' }) };
    },
  };
  const applied = plugin.init({
    access: { authentication: 'required' },
    mcp: { enabled: true, maxResultBytes: 1024 } satisfies NetScriptMcpMeta,
  });
  assertEquals(applied, {
    access: { authentication: 'required' },
    mcp: { enabled: true, name: 'orders_list' },
  });
});

Deno.test('contracts/mcp: deno info graph has zero server dependencies and rejects server imports', async () => {
  const entrypoint = new URL('../src/mcp/mod.ts', import.meta.url).href;
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--no-lock', '--json', entrypoint],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stderr = new TextDecoder().decode(output.stderr);
  assertEquals(output.code, 0, stderr);

  const infoJson: unknown = JSON.parse(new TextDecoder().decode(output.stdout));
  const specifiers = collectGraphSpecifiers(infoJson);
  assert(specifiers.length >= 2, 'expected deno info to list local mcp modules');
  assertEquals(
    findForbiddenSpecifiers(specifiers),
    [],
    `forbidden server/runtime specifiers found in ./mcp graph: ${specifiers.join(', ')}`,
  );

  // Negative control: a real module importing a server/Node module fails the browser-graph gate.
  const tempDir = await Deno.makeTempDir({ prefix: 'netscript-contracts-mcp-graph-' });
  try {
    const serverImportFixture = `${tempDir}/server-import.ts`;
    await Deno.writeTextFile(
      serverImportFixture,
      [
        `import { AsyncLocalStorage } from 'node:async_hooks';`,
        `import { mcpMeta } from '${entrypoint}';`,
        `export const als = new AsyncLocalStorage<string>();`,
        `export const meta = mcpMeta({ enabled: true });`,
      ].join('\n'),
    );
    const negOutput = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--no-lock', '--json', serverImportFixture],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(negOutput.code, 0, new TextDecoder().decode(negOutput.stderr));
    const negSpecifiers = collectGraphSpecifiers(
      JSON.parse(new TextDecoder().decode(negOutput.stdout)),
    );
    const negForbidden = findForbiddenSpecifiers(negSpecifiers);
    assert(
      negForbidden.includes('node:async_hooks'),
      `expected server import fixture to fail browser-graph check; got: ${negForbidden.join(', ')}`,
    );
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
        `  getMcpMeta,`,
        `  mcpMeta,`,
        `  type NetScriptMcpIcon,`,
        `  type NetScriptMcpMeta,`,
        `  type NetScriptMcpMetaPlugin,`,
        `  type NetScriptMcpProcedureCarrier,`,
        `  type NetScriptMcpToolAnnotations,`,
        `} from '${mcpEntrypoint}';`,
        ``,
        `export const annotations: NetScriptMcpToolAnnotations = { readOnlyHint: true };`,
        `export const icon: NetScriptMcpIcon = { src: 'https://cdn.example.com/tool.svg' };`,
        `export const config: NetScriptMcpMeta = { enabled: true, name: 'orders_get', annotations, icons: [icon] };`,
        `export const applied: { readonly mcp: NetScriptMcpMeta } = mcpMeta(config);`,
        `export const carrier: NetScriptMcpProcedureCarrier = { '~orpc': { meta: applied } };`,
        `export const extracted: NetScriptMcpMeta | undefined = getMcpMeta(carrier);`,
        `export const plugin: NetScriptMcpMetaPlugin = { name: 'mcp', init: (m) => ({ ...m, ...applied }) };`,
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
        `export const meta: { readonly mcp: { readonly enabled: boolean } } = mcpMeta({ enabled: true });`,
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

Deno.test('contracts/mcp: exports exactly 7 symbols (<= 20) and adds 0 exports to root mod.ts', async () => {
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
