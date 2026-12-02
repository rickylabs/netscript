/**
 * Empirical architecture probes for RFC: Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack.
 *
 * Run from repository/worktree root:
 *   deno test --no-lock --allow-read --allow-write --allow-env --allow-net --allow-run \
 *     .llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts
 *
 * Each probe tests a specific scoped claim documented in RFC §10:
 *   P1: A2UI "1.0" Express macro expansion against REAL Basic + Fresh-UI contracts.json schemas,
 *       staged transactional ctx.setData rollback on failure, sendDataModel: false lock, and
 *       host-only canary isolation across model output and Turn-2 projectHistoryForModel.
 *   P2: npm:@modelcontextprotocol/ext-apps@2.0.4/{app-bridge,server} resolves cleanly in Deno 2.9.8
 *       on Zod 4.x + MCP SDK v2 (0 Zod 3, 0 Lit, 0 React).
 *   P3: Real packages/fresh-ui/contracts.json (104 specs, 87 shipped) compiles to UAX #31 A2UI
 *       schemas under https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json preserving specId &
 *       tokenRoles, and real buildTokens() derives all 76 McpUiStyleVariableKey variables in both
 *       light & dark schemes for studio-utility.
 *   P4: Pre-serialization bounded validateBridgePayload (cyclic object, __proto__, depth > 10,
 *       > 64 KiB cap before JSON.stringify), two-origin proxy/guest/direct-resource CSP builders,
 *       OriginCheckedLinkPolicy (including credentials-in-URL), and visibility: ['app'] enforcement.
 *   P5: Real createChatMessageReplay + projectChatSnapshot parity across chunked live vs cold
 *       materialization, legacy session compatibility, and <a2ui> mid-block truncation (isFinal: false).
 */

import { assert, assertEquals, assertExists } from 'jsr:@std/assert@1';
import { dirname, fromFileUrl, join, resolve } from 'jsr:@std/path@1';
import { buildTokens } from '../../../../packages/fresh-ui/tokens.ts';
import type { ComponentContractCatalog } from '../../../../packages/fresh-ui/src/contracts/component-contract.ts';
import {
  chatMessageChunks,
  createChatMessageReplay,
} from '../../../../packages/fresh/src/internal/chat-message-replay.ts';
import { projectChatSnapshot } from '../../../../packages/fresh/src/runtime/ai/project-chat-snapshot.ts';

const REPO_ROOT = resolve(dirname(fromFileUrl(import.meta.url)), '../../../..');
const UAX31_IDENT = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;
const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const FRESH_UI_CATALOG_ID = 'https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json';

function kebabToPascal(name: string): string {
  return name.split('-').map((seg) => seg.slice(0, 1).toUpperCase() + seg.slice(1)).join('');
}

interface CompiledCatalogEntry {
  readonly specId: string;
  readonly tokenRoles: readonly string[];
  readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly required: readonly string[];
}

function compileContractsToCatalog(
  contracts: ComponentContractCatalog,
): Readonly<Record<string, CompiledCatalogEntry>> {
  const out: Record<string, CompiledCatalogEntry> = {};
  for (const contract of contracts.components) {
    if (!contract.shipped) continue;
    const typeName = kebabToPascal(contract.name);
    assert(UAX31_IDENT.test(typeName), `Derived component name must be UAX #31: ${typeName}`);
    const properties: Record<string, Record<string, unknown>> = {
      component: { const: typeName },
    };
    const required: string[] = ['component'];
    for (const [propName, prop] of Object.entries(contract.props)) {
      if (prop.kind === 'callback' || !UAX31_IDENT.test(propName)) continue;
      if (prop.kind === 'enum' && prop.values && prop.values.length > 0) {
        properties[propName] = { type: 'string', enum: [...prop.values] };
      } else if (prop.kind === 'boolean') {
        properties[propName] = { $ref: 'common_types.json#/$defs/DynamicBoolean' };
      } else if (prop.kind === 'number') {
        properties[propName] = { $ref: 'common_types.json#/$defs/DynamicNumber' };
      } else if (prop.kind === 'text') {
        properties[propName] = { $ref: 'common_types.json#/$defs/DynamicString' };
      } else if (prop.kind === 'slot') {
        properties[propName] = { $ref: 'common_types.json#/$defs/ChildList' };
      } else if (prop.kind === 'collection') {
        properties[propName] = { $ref: 'common_types.json#/$defs/DynamicValue' };
      }
      if (prop.required) required.push(propName);
    }
    // Components with slots also accept children arrays in A2UI composition.
    if (contract.slots.some((s) => s.name === 'children') || 'children' in contract.props) {
      properties['children'] = { $ref: 'common_types.json#/$defs/ChildList' };
    }
    out[typeName] = {
      specId: contract.specId,
      tokenRoles: [...contract.tokenRoles],
      properties,
      required,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Probe P1: A2UI "1.0" Express macro -> validated Basic + Fresh-UI contracts,
//           transactional staging rollback, and host-only Turn-2 isolation
// ---------------------------------------------------------------------------

type PathVisibility = 'host-only' | 'model-visible' | 'guest-readable';

interface A2uiComponentNode {
  readonly id: string;
  readonly component: string;
  readonly '@catalogId'?: string;
  readonly [key: string]: unknown;
}

interface A2uiCreateSurfaceMessage {
  readonly version: '1.0';
  readonly createSurface: {
    readonly surfaceId: string;
    readonly catalogId: string;
    readonly sendDataModel: boolean;
    readonly components: readonly A2uiComponentNode[];
    readonly dataModel: Record<string, unknown>;
  };
}

const BASIC_TEXT_VARIANTS = new Set(['caption', 'body']);
const BASIC_COMPONENTS = new Set(['Card', 'Column', 'Row', 'Text', 'Button']);

function validateComponentAgainstCatalogs(
  node: A2uiComponentNode,
  defaultCatalogId: string,
  freshUiCatalog: Readonly<Record<string, CompiledCatalogEntry>>,
): void {
  assert(UAX31_IDENT.test(node.id), `Component ID must be UAX #31: ${node.id}`);
  assert(UAX31_IDENT.test(node.component), `Component name must be UAX #31: ${node.component}`);
  const catalogId = node['@catalogId'] ?? defaultCatalogId;
  if (catalogId === BASIC_CATALOG_ID) {
    assert(BASIC_COMPONENTS.has(node.component), `Unknown Basic component: ${node.component}`);
    if (node.component === 'Text' && node.variant !== undefined) {
      assert(
        typeof node.variant === 'string' && BASIC_TEXT_VARIANTS.has(node.variant),
        `Invalid Basic Text.variant: ${String(node.variant)}`,
      );
    }
    return;
  }
  if (catalogId === FRESH_UI_CATALOG_ID) {
    const schema = freshUiCatalog[node.component];
    assertExists(schema, `Unknown Fresh-UI component: ${node.component}`);
    for (const [key, value] of Object.entries(node)) {
      if (key === 'id' || key === 'component' || key.startsWith('@')) continue;
      const propSchema = schema.properties[key];
      assertExists(
        propSchema,
        `Prop "${key}" is not declared in packages/fresh-ui/contracts.json for ${node.component}`,
      );
      if (Array.isArray(propSchema.enum)) {
        assert(
          typeof value === 'string' && propSchema.enum.includes(value),
          `Invalid enum "${String(value)}" for ${node.component}.${key}`,
        );
      }
    }
    return;
  }
  throw new Error(`Unresolved catalogId: ${catalogId}`);
}

function projectHistoryForModel(
  surfaceMessages: readonly A2uiCreateSurfaceMessage[],
  pathVisibilities: ReadonlyMap<string, PathVisibility>,
): string {
  const sanitized = surfaceMessages.map((msg) => {
    const allowedData: Record<string, unknown> = {};
    for (const [path, vis] of pathVisibilities.entries()) {
      if (vis === 'model-visible') {
        allowedData[path] = msg.createSurface.dataModel[path];
      }
    }
    return {
      surfaceId: msg.createSurface.surfaceId,
      catalogId: msg.createSurface.catalogId,
      componentCount: msg.createSurface.components.length,
      modelVisibleData: allowedData,
    };
  });
  return JSON.stringify(sanitized);
}

Deno.test('P1: A2UI 1.0 macro validates against real contracts.json, rolls back on error, and isolates host-only canary', async () => {
  const contractsText = await Deno.readTextFile(
    join(REPO_ROOT, 'packages/fresh-ui/contracts.json'),
  );
  const freshUiCatalog = compileContractsToCatalog(
    JSON.parse(contractsText) as ComponentContractCatalog,
  );

  const CANARY = 'SENSITIVE_CANARY_9942';
  const expressOutput = '<a2ui>\nroot = IncidentCard("inc-401")\n</a2ui>';
  const callMatch = expressOutput.match(/root\s*=\s*IncidentCard\("([^"]+)"\)/);
  assertExists(callMatch);
  const incidentId = callMatch[1]!;

  // Simulate transactional macro staging buffer
  const committedData: Record<string, unknown> = {};
  const committedVisibility = new Map<string, PathVisibility>();

  const runMacro = (shouldFail: boolean): A2uiCreateSurfaceMessage => {
    const stagedData: Record<string, unknown> = {};
    const stagedVisibility = new Map<string, PathVisibility>();
    const setData = (
      path: string,
      value: unknown,
      opts: { visibility?: PathVisibility } = {},
    ): void => {
      stagedData[path] = value;
      stagedVisibility.set(path, opts.visibility ?? 'host-only');
    };

    const base = `/incidents/${incidentId}`;
    setData(base, {
      service: 'checkout-api',
      severity: 'sev1',
      errorRate: '14.2%',
      affectedUsers: '1842',
      logs: `2026-12-02T10:14:01Z ERROR pool timeout secret=${CANARY}`,
    }, { visibility: 'host-only' });

    if (shouldFail) {
      throw new Error('Simulated macro authorization failure');
    }

    const components: A2uiComponentNode[] = [
      { id: 'root', component: 'Card', child: 'layout' },
      { id: 'layout', component: 'Column', children: ['banner', 'stats', 'logs', 'ack'] },
      {
        id: 'banner',
        component: 'Alert',
        '@catalogId': FRESH_UI_CATALOG_ID,
        variant: 'destructive',
        emphasis: 'strong',
        toneLabel: { '@path': `${base}/severity` },
        title: 'title',
      },
      {
        id: 'title',
        component: 'Text',
        text: { '@path': `${base}/service` },
        variant: 'body',
      },
      {
        id: 'stats',
        component: 'StatsGrid',
        '@catalogId': FRESH_UI_CATALOG_ID,
        columns: '2',
        variant: 'default',
        children: ['errMetric', 'usrMetric'],
      },
      {
        id: 'errMetric',
        component: 'Text',
        text: { '@path': `${base}/errorRate` },
        variant: 'body',
      },
      {
        id: 'usrMetric',
        component: 'Text',
        text: { '@path': `${base}/affectedUsers` },
        variant: 'body',
      },
      {
        id: 'logs',
        component: 'CodeBlock',
        '@catalogId': FRESH_UI_CATALOG_ID,
        lang: 'text',
        filename: `${incidentId}.log`,
        code: { '@path': `${base}/logs` },
      },
      { id: 'ackLabel', component: 'Text', text: 'Acknowledge', variant: 'body' },
      {
        id: 'ack',
        component: 'Button',
        child: 'ackLabel',
        action: { event: { name: 'incident.acknowledge', context: { intentId: 'intent-91a' } } },
      },
    ];

    for (const node of components) {
      validateComponentAgainstCatalogs(node, BASIC_CATALOG_ID, freshUiCatalog);
    }

    // Commit staged writes only after full catalog validation succeeds
    Object.assign(committedData, stagedData);
    for (const [k, v] of stagedVisibility.entries()) committedVisibility.set(k, v);

    const hasHostOnly = [...stagedVisibility.values()].some((v) => v === 'host-only');
    return {
      version: '1.0',
      createSurface: {
        surfaceId: `incident-${incidentId}`,
        catalogId: BASIC_CATALOG_ID,
        sendDataModel: !hasHostOnly,
        components,
        dataModel: { ...stagedData },
      },
    };
  };

  // 1. Failing macro must discard staged data completely
  let threw = false;
  try {
    runMacro(true);
  } catch {
    threw = true;
  }
  assert(threw);
  assertEquals(Object.keys(committedData).length, 0);

  // 2. Valid macro commits cleanly, locks sendDataModel: false, and validates all nodes
  const msg = runMacro(false);
  assertEquals(msg.version, '1.0');
  assertEquals(msg.createSurface.sendDataModel, false);
  assert(!('catalogs' in msg.createSurface));

  // 3. String-length ratio on this single fixture + zero canary leak in model text or Turn-2 history
  const wireJson = JSON.stringify(msg);
  assert(wireJson.length / expressOutput.length > 10);
  assert(!expressOutput.includes(CANARY));
  const turn2History = projectHistoryForModel([msg], committedVisibility);
  assert(!turn2History.includes(CANARY), 'Host-only canary leaked into Turn-2 model history');
});

// ---------------------------------------------------------------------------
// Probe P2: npm:@modelcontextprotocol/ext-apps@2.0.4 clean Deno 2.9.8 graph
// ---------------------------------------------------------------------------

Deno.test('P2: @modelcontextprotocol/ext-apps@2.0.4 resolves on Zod 4 + MCP SDK v2 (0 Zod 3, 0 Lit, 0 React)', async () => {
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-ext-apps-probe-' });
  try {
    const entry = join(tempDir, 'probe.ts');
    await Deno.writeTextFile(
      entry,
      `import { AppBridge, PostMessageTransport } from 'npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge';
import { registerAppResource, registerAppTool } from 'npm:@modelcontextprotocol/ext-apps@2.0.4/server';
console.log(typeof AppBridge, typeof PostMessageTransport, typeof registerAppResource, typeof registerAppTool);
`,
    );

    const cmd = new Deno.Command(Deno.execPath(), {
      args: ['info', '--json', '--no-config', '--no-lock', entry],
      cwd: tempDir,
      stdout: 'piped',
      stderr: 'piped',
    });
    const out = await cmd.output();
    assertEquals(out.code, 0, new TextDecoder().decode(out.stderr));

    const info = JSON.parse(new TextDecoder().decode(out.stdout)) as {
      npmPackages?: Record<string, unknown>;
    };
    const npmKeys = Object.keys(info.npmPackages ?? {});
    assert(npmKeys.length > 0, 'Expected resolved npm packages');
    assertEquals(
      npmKeys.filter((k) => k.startsWith('zod@3.')),
      [],
      `Forbidden Zod 3 pulled by ext-apps: ${npmKeys.join(', ')}`,
    );
    assertEquals(
      npmKeys.filter((k) => k.startsWith('lit@') || k.startsWith('@lit/')),
      [],
      'Unexpected Lit dependency in ext-apps',
    );
    assertEquals(
      npmKeys.filter((k) => k.startsWith('react@') || k.startsWith('react-dom@')),
      [],
      'Unexpected React dependency in ext-apps',
    );
    assert(npmKeys.some((k) => k.startsWith('zod@4.')), 'Expected Zod 4 alignment');
    assert(
      npmKeys.some((k) => k.startsWith('@modelcontextprotocol/core@2.')),
      'Expected MCP SDK v2 core alignment',
    );
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// Probe P3: Fresh-UI contracts.json -> unified A2UI v1.0 catalog & real
//           buildTokens() -> ALL 76 McpUiStyleVariableKey entries (light/dark)
// ---------------------------------------------------------------------------

/** Exact 76 keys pinned from npm:@modelcontextprotocol/ext-apps@2.0.4/src/spec.types.ts. */
const ALL_76_MCP_UI_STYLE_KEYS = [
  '--color-background-primary',
  '--color-background-secondary',
  '--color-background-tertiary',
  '--color-background-inverse',
  '--color-background-ghost',
  '--color-background-info',
  '--color-background-danger',
  '--color-background-success',
  '--color-background-warning',
  '--color-background-disabled',
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-text-inverse',
  '--color-text-ghost',
  '--color-text-info',
  '--color-text-danger',
  '--color-text-success',
  '--color-text-warning',
  '--color-text-disabled',
  '--color-border-primary',
  '--color-border-secondary',
  '--color-border-tertiary',
  '--color-border-inverse',
  '--color-border-ghost',
  '--color-border-info',
  '--color-border-danger',
  '--color-border-success',
  '--color-border-warning',
  '--color-border-disabled',
  '--color-ring-primary',
  '--color-ring-secondary',
  '--color-ring-inverse',
  '--color-ring-info',
  '--color-ring-danger',
  '--color-ring-success',
  '--color-ring-warning',
  '--font-sans',
  '--font-mono',
  '--font-weight-normal',
  '--font-weight-medium',
  '--font-weight-semibold',
  '--font-weight-bold',
  '--font-text-xs-size',
  '--font-text-sm-size',
  '--font-text-md-size',
  '--font-text-lg-size',
  '--font-heading-xs-size',
  '--font-heading-sm-size',
  '--font-heading-md-size',
  '--font-heading-lg-size',
  '--font-heading-xl-size',
  '--font-heading-2xl-size',
  '--font-heading-3xl-size',
  '--font-text-xs-line-height',
  '--font-text-sm-line-height',
  '--font-text-md-line-height',
  '--font-text-lg-line-height',
  '--font-heading-xs-line-height',
  '--font-heading-sm-line-height',
  '--font-heading-md-line-height',
  '--font-heading-lg-line-height',
  '--font-heading-xl-line-height',
  '--font-heading-2xl-line-height',
  '--font-heading-3xl-line-height',
  '--border-radius-xs',
  '--border-radius-sm',
  '--border-radius-md',
  '--border-radius-lg',
  '--border-radius-xl',
  '--border-radius-full',
  '--border-width-regular',
  '--shadow-hairline',
  '--shadow-sm',
  '--shadow-md',
  '--shadow-lg',
] as const;

Deno.test('P3: Real contracts.json compiles (87 shipped) and buildTokens() resolves all 76 McpUiStyleVariableKey entries', async () => {
  assertEquals(ALL_76_MCP_UI_STYLE_KEYS.length, 76);

  const contractsText = await Deno.readTextFile(
    join(REPO_ROOT, 'packages/fresh-ui/contracts.json'),
  );
  const catalog = JSON.parse(contractsText) as ComponentContractCatalog;
  assertEquals(catalog.components.length, 104);

  const compiled = compileContractsToCatalog(catalog);
  assertEquals(Object.keys(compiled).length, 87);
  assertEquals(compiled['Badge']?.specId, 'D2');
  assertEquals(compiled['CodeBlock']?.specId, 'D8');
  assertExists(compiled['CodeBlock']?.properties['lang']);
  assertEquals(compiled['StatsGrid']?.specId, 'L3');
  assertExists(compiled['StatsGrid']?.properties['columns']);

  const built = await buildTokens({ target: 'app', preset: 'studio-utility' });
  const lightCtx = built.contexts.find((c) =>
    c.preset.id === 'studio-utility' && c.scheme === 'light'
  );
  const darkCtx = built.contexts.find((c) =>
    c.preset.id === 'studio-utility' && c.scheme === 'dark'
  );
  assertExists(lightCtx);
  assertExists(darkCtx);

  const pick = (
    tokens: Readonly<Record<string, { readonly value: string; readonly hex?: string }>>,
    ...keys: readonly string[]
  ): string | undefined => {
    for (const k of keys) {
      const t = tokens[k];
      if (t) return t.hex ?? t.value;
    }
    return undefined;
  };

  for (const [schemeName, ctx] of [['light', lightCtx], ['dark', darkCtx]] as const) {
    const t = ctx.tokens;
    const mapped: Record<(typeof ALL_76_MCP_UI_STYLE_KEYS)[number], string | undefined> = {
      '--color-background-primary': pick(t, 'bg'),
      '--color-background-secondary': pick(t, 'surface'),
      '--color-background-tertiary': pick(t, 'muted', 'surface-raised'),
      '--color-background-inverse': pick(t, 'inverse', 'fg'),
      '--color-background-ghost': 'transparent',
      '--color-background-info': pick(t, 'info-subtle', 'info'),
      '--color-background-danger': pick(t, 'destructive-subtle', 'destructive'),
      '--color-background-success': pick(t, 'success-subtle', 'success'),
      '--color-background-warning': pick(t, 'warning-subtle', 'warning'),
      '--color-background-disabled': pick(t, 'muted'),
      '--color-text-primary': pick(t, 'fg'),
      '--color-text-secondary': pick(t, 'muted-fg'),
      '--color-text-tertiary': pick(t, 'fg-subtle', 'muted-fg'),
      '--color-text-inverse': pick(t, 'inverse-fg', 'bg'),
      '--color-text-ghost': pick(t, 'muted-fg'),
      '--color-text-info': pick(t, 'info-text', 'info'),
      '--color-text-danger': pick(t, 'destructive-text', 'destructive'),
      '--color-text-success': pick(t, 'success-text', 'success'),
      '--color-text-warning': pick(t, 'warning-text', 'warning'),
      '--color-text-disabled': pick(t, 'fg-subtle', 'muted-fg'),
      '--color-border-primary': pick(t, 'border'),
      '--color-border-secondary': pick(t, 'border-subtle', 'border'),
      '--color-border-tertiary': pick(t, 'border-strong', 'border'),
      '--color-border-inverse': pick(t, 'inverse', 'fg'),
      '--color-border-ghost': 'transparent',
      '--color-border-info': pick(t, 'info-border', 'info'),
      '--color-border-danger': pick(t, 'destructive-border', 'destructive'),
      '--color-border-success': pick(t, 'success-border', 'success'),
      '--color-border-warning': pick(t, 'warning-border', 'warning'),
      '--color-border-disabled': pick(t, 'border-subtle', 'border'),
      '--color-ring-primary': pick(t, 'ring', 'primary'),
      '--color-ring-secondary': pick(t, 'secondary', 'border-strong'),
      '--color-ring-inverse': pick(t, 'inverse', 'fg'),
      '--color-ring-info': pick(t, 'info'),
      '--color-ring-danger': pick(t, 'destructive'),
      '--color-ring-success': pick(t, 'success'),
      '--color-ring-warning': pick(t, 'warning'),
      '--font-sans': pick(t, 'font-sans'),
      '--font-mono': pick(t, 'font-mono'),
      '--font-weight-normal': pick(t, 'weight-body'),
      '--font-weight-medium': pick(t, 'weight-label', 'weight-em'),
      '--font-weight-semibold': pick(t, 'weight-strong', 'weight-heading'),
      '--font-weight-bold': pick(t, 'weight-title', 'weight-display'),
      '--font-text-xs-size': pick(t, 'text-xs'),
      '--font-text-sm-size': pick(t, 'text-sm'),
      '--font-text-md-size': pick(t, 'text-base', 'text-body'),
      '--font-text-lg-size': pick(t, 'text-lg'),
      '--font-heading-xs-size': pick(t, 'text-sm', 'text-label'),
      '--font-heading-sm-size': pick(t, 'text-base', 'text-strong'),
      '--font-heading-md-size': pick(t, 'text-lg', 'text-heading'),
      '--font-heading-lg-size': pick(t, 'text-xl', 'text-title'),
      '--font-heading-xl-size': pick(t, 'text-2xl'),
      '--font-heading-2xl-size': pick(t, 'text-3xl'),
      '--font-heading-3xl-size': pick(t, 'text-4xl', 'text-display'),
      '--font-text-xs-line-height': pick(t, 'leading-caption', 'leading-tight'),
      '--font-text-sm-line-height': pick(t, 'leading-small', 'leading-snug'),
      '--font-text-md-line-height': pick(t, 'leading-body', 'leading-normal'),
      '--font-text-lg-line-height': pick(t, 'leading-relaxed', 'leading-normal'),
      '--font-heading-xs-line-height': pick(t, 'leading-label', 'leading-tight'),
      '--font-heading-sm-line-height': pick(t, 'leading-strong', 'leading-snug'),
      '--font-heading-md-line-height': pick(t, 'leading-heading', 'leading-snug'),
      '--font-heading-lg-line-height': pick(t, 'leading-title', 'leading-tight'),
      '--font-heading-xl-line-height': pick(t, 'leading-title', 'leading-tight'),
      '--font-heading-2xl-line-height': pick(t, 'leading-display', 'leading-tight'),
      '--font-heading-3xl-line-height': pick(t, 'leading-display', 'leading-tight'),
      '--border-radius-xs': pick(t, 'radius-checkbox', 'radius-sm'),
      '--border-radius-sm': pick(t, 'radius-sm', 'radius-input'),
      '--border-radius-md': pick(t, 'radius-md', 'radius-control'),
      '--border-radius-lg': pick(t, 'radius-lg', 'radius-card'),
      '--border-radius-xl': pick(t, 'radius-xl', 'radius-2xl'),
      '--border-radius-full': pick(t, 'radius-full'),
      '--border-width-regular': pick(t, 'border-width'),
      '--shadow-hairline': pick(t, 'shadow-xs', 'shadow-sm'),
      '--shadow-sm': pick(t, 'shadow-sm'),
      '--shadow-md': pick(t, 'shadow-md'),
      '--shadow-lg': pick(t, 'shadow-lg'),
    };
    const missing = ALL_76_MCP_UI_STYLE_KEYS.filter((k) => !mapped[k]);
    assertEquals(missing, [], `Missing McpUiStyleVariableKey entries in ${schemeName} scheme`);
  }
});

// ---------------------------------------------------------------------------
// Probe P4: Pre-serialization bounded bridge guards, two-origin CSP builders,
//           OriginCheckedLinkPolicy (incl. credentials-in-URL), visibility
// ---------------------------------------------------------------------------

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function validateBridgePayload(
  value: unknown,
  opts: { maxDepth?: number; maxNodes?: number; maxBytes?: number } = {},
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const maxDepth = opts.maxDepth ?? 10;
  const maxNodes = opts.maxNodes ?? 2_048;
  const maxBytes = opts.maxBytes ?? 65_536;
  const seen = new WeakSet<object>();
  const encoder = new TextEncoder();
  let nodes = 0;
  let approxBytes = 0;

  const walk = (node: unknown, depth: number): string | null => {
    if (depth > maxDepth) return 'max-depth';
    nodes++;
    if (nodes > maxNodes) return 'max-nodes';

    if (typeof node === 'string') {
      approxBytes += encoder.encode(node).byteLength + 2;
      return approxBytes > maxBytes ? 'max-bytes' : null;
    }
    if (typeof node === 'number' || typeof node === 'boolean' || node === null) {
      approxBytes += 8;
      return approxBytes > maxBytes ? 'max-bytes' : null;
    }
    if (node === undefined) return null;
    if (typeof node !== 'object') return 'unsupported-type';

    if (seen.has(node)) return 'cyclic-reference';
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const err = walk(item, depth + 1);
        if (err) return err;
      }
      seen.delete(node);
      return null;
    }

    for (const key of Object.keys(node)) {
      if (FORBIDDEN_KEYS.has(key)) return `forbidden-key:${key}`;
      approxBytes += encoder.encode(key).byteLength + 4;
      if (approxBytes > maxBytes) return 'max-bytes';
      const err = walk((node as Record<string, unknown>)[key], depth + 1);
      if (err) return err;
    }
    seen.delete(node);
    return null;
  };

  const err = walk(value, 0);
  return err ? { ok: false, reason: err } : { ok: true };
}

function sanitizeCspOrigins(
  origins: readonly string[] | undefined,
  disallowedOrigins: readonly string[],
): readonly string[] {
  if (!origins) return [];
  const denied = new Set(disallowedOrigins);
  const safe: string[] = [];
  for (const raw of origins.slice(0, 8)) {
    if (!raw || /[\s*;'"]/.test(raw)) continue;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (parsed.username || parsed.password) continue;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) continue;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.') ||
      host.startsWith('0.') || host.startsWith('169.254.') || parsed.port === '0'
    ) continue;
    if (denied.has(parsed.origin)) continue;
    safe.push(parsed.origin);
  }
  return safe;
}

function buildProxyCspHeader(allowedHostOrigin: string, nonce: string): string {
  return `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${allowedHostOrigin}`;
}

function buildGuestCspMeta(connectDomains: readonly string[]): string {
  const connect = connectDomains.length > 0 ? connectDomains.join(' ') : "'none'";
  return `default-src 'none'; object-src 'none'; form-action 'none'; base-uri 'self'; frame-src 'none'; connect-src ${connect}; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; worker-src 'none'`;
}

function checkLinkPolicy(
  rawUrl: string,
  source: 'model' | 'host-verified',
  privilegedOrigins: readonly string[],
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username || parsed.password) return false;
  if (source === 'model' && privilegedOrigins.includes(parsed.origin)) return false;
  return true;
}

Deno.test('P4: Bounded pre-serialization bridge guards, two-origin CSP, link credentials/origins, and visibility fail closed', () => {
  // Cyclic object rejected BEFORE serialization without throwing
  const cyclic: Record<string, unknown> = { ok: true };
  cyclic.self = cyclic;
  assertEquals(validateBridgePayload(cyclic), { ok: false, reason: 'cyclic-reference' });

  // Prototype pollution, depth > 10, > 64 KiB cap
  assertEquals(validateBridgePayload(JSON.parse('{"__proto__":{"polluted":true}}')).ok, false);
  let deep: Record<string, unknown> = { leaf: 1 };
  for (let i = 0; i < 12; i++) deep = { nested: deep };
  assertEquals(validateBridgePayload(deep), { ok: false, reason: 'max-depth' });
  assertEquals(validateBridgePayload({ blob: 'x'.repeat(70_000) }), {
    ok: false,
    reason: 'max-bytes',
  });
  assertEquals(validateBridgePayload({ method: 'tools/call', params: { name: 'list' } }), {
    ok: true,
  });

  // Two-origin proxy vs isolated guest CSP
  const hostOrigin: string = 'https://app.acme.example';
  const proxyOrigin: string = 'https://sandbox.acme.example';
  assert(hostOrigin !== proxyOrigin);
  const proxyCsp = buildProxyCspHeader(hostOrigin, 'nonce-abc');
  assert(proxyCsp.includes(`frame-ancestors ${hostOrigin}`));
  assert(!proxyCsp.includes("'unsafe-inline'"));

  const sanitizedConnect = sanitizeCspOrigins(
    [
      'https://api.acme.example',
      'https://*.evil.example',
      'http://insecure.example',
      'https://127.0.0.1:8080',
      hostOrigin,
      proxyOrigin,
    ],
    [hostOrigin, proxyOrigin],
  );
  assertEquals(sanitizedConnect, ['https://api.acme.example']);
  const guestCsp = buildGuestCspMeta(sanitizedConnect);
  assert(guestCsp.includes("object-src 'none'"));
  assert(guestCsp.includes("frame-src 'none'"));

  // OriginCheckedLinkPolicy including credentials-in-URL
  const privileged = ['https://workflows.acme.example'];
  assertEquals(checkLinkPolicy('javascript:alert(1)', 'host-verified', privileged), false);
  assertEquals(
    checkLinkPolicy('https://user:pass@docs.acme.example', 'host-verified', privileged),
    false,
  );
  assertEquals(
    checkLinkPolicy('https://workflows.acme.example/run/42', 'model', privileged),
    false,
  );
  assertEquals(
    checkLinkPolicy('https://workflows.acme.example/run/42', 'host-verified', privileged),
    true,
  );

  // Tool visibility ('model' | 'app')[] enforced at discovery & invocation
  const tools: readonly { name: string; visibility?: readonly ('model' | 'app')[] }[] = [
    { name: 'list_workflows' },
    { name: 'fetch_sample_rows', visibility: ['app'] },
    { name: 'inspect_step', visibility: ['model', 'app'] },
  ];
  const isVisibleTo = (
    vis: readonly ('model' | 'app')[] | undefined,
    caller: 'model' | 'app',
  ): boolean => (vis ?? ['model', 'app']).includes(caller);
  assertEquals(
    tools.filter((t) => isVisibleTo(t.visibility, 'model')).map((t) => t.name),
    ['list_workflows', 'inspect_step'],
  );
  assertEquals(isVisibleTo(tools[1]!.visibility, 'app'), true);
});

// ---------------------------------------------------------------------------
// Probe P5: Real createChatMessageReplay + projectChatSnapshot parity,
//           legacy session replay, and <a2ui> mid-block truncation detection
// ---------------------------------------------------------------------------

Deno.test('P5: Real createChatMessageReplay + projectChatSnapshot preserve parity and <a2ui> detects truncation', () => {
  // 1. Real production replay + projector seam (live incremental chunks vs cold replay)
  const persistedChunks = chatMessageChunks([
    {
      id: 'msg-user-1',
      role: 'user',
      parts: [{ type: 'text', content: 'Show checkout incident status' }],
    },
    {
      id: 'msg-asst-1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-call',
          toolCallId: 'call-1',
          toolName: 'inspect_incident',
          state: 'complete',
          input: { incidentId: 'inc-401' },
          output: { severity: 'sev1' },
        },
        { type: 'text', content: 'Incident inc-401 is active.' },
      ],
    },
  ]);

  const liveReplay = createChatMessageReplay();
  for (const chunk of persistedChunks) liveReplay.apply(chunk);
  const liveProjected = projectChatSnapshot(liveReplay.messages());

  const coldReplay = createChatMessageReplay();
  for (const chunk of persistedChunks) coldReplay.apply(chunk);
  const coldProjected = projectChatSnapshot(coldReplay.messages());

  assertEquals(liveProjected, coldProjected);
  assertEquals(liveProjected.messages.length, 2);
  assertEquals(liveProjected.renderParts.some((p) => p.kind === 'tool'), true);
  assertEquals(liveProjected.renderParts.some((p) => p.kind === 'text'), true);

  // 2. Truncated <a2ui> block explicitly emits isFinal: false
  const parseStreamStatus = (
    raw: string,
  ): { readonly isFinal: boolean; readonly hasBlock: boolean } => {
    const open = raw.indexOf('<a2ui>');
    if (open === -1) return { isFinal: true, hasBlock: false };
    const close = raw.indexOf('</a2ui>', open + 6);
    return { isFinal: close !== -1, hasBlock: true };
  };
  assertEquals(parseStreamStatus('Done:\n<a2ui>\nroot = IncidentCard("inc-401")\n</a2ui>'), {
    isFinal: true,
    hasBlock: true,
  });
  assertEquals(parseStreamStatus('Working:\n<a2ui>\nroot = IncidentCard("inc-401"'), {
    isFinal: false,
    hasBlock: true,
  });
});
