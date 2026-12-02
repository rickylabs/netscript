/**
 * Standalone empirical probes for RFC: A2UI 1.0 & MCP Apps (MCPUI) Integration.
 *
 * Run with:
 *   deno test --no-lock --allow-read --allow-write --allow-env --allow-net --allow-run \
 *     .llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts
 */

import { assert, assertEquals, assertExists } from '@std/assert';
import { join } from '@std/path';
import { buildTokens } from '../../../../packages/fresh-ui/tokens.ts';
import type { ComponentContractCatalog } from '../../../../packages/fresh-ui/contracts.ts';

const REPO_ROOT = join(import.meta.dirname ?? '.', '../../../..');
const UAX31_IDENT = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

// ---------------------------------------------------------------------------
// Probe P1: A2UI v1.0 wire envelope, Express token compression & TS Macro
//           server-side data isolation (sensitive rows never enter LLM text)
// ---------------------------------------------------------------------------

interface A2uiComponent {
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
    readonly components: readonly A2uiComponent[];
    readonly dataModel: Record<string, unknown>;
  };
}

interface IncidentRecord {
  readonly id: string;
  readonly service: string;
  readonly severity: 'sev1' | 'sev2' | 'sev3';
  readonly errorRatePct: number;
  readonly affectedUsers: number;
  readonly recentLogs: readonly string[];
}

const SENSITIVE_INCIDENTS: Readonly<Record<string, IncidentRecord>> = {
  'inc-401': {
    id: 'inc-401',
    service: 'acme-checkout',
    severity: 'sev1',
    errorRatePct: 18.4,
    affectedUsers: 1420,
    recentLogs: [
      '2026-12-02T12:01:02Z ERROR payment_gateway timeout tenant=acme-eu-01 card_bin_masked=4242',
      '2026-12-02T12:01:05Z WARN circuit_breaker open upstream=ledger-db-primary',
      '2026-12-02T12:01:09Z ERROR retry_exhausted order_batch=99182 latency_ms=8420',
    ],
  },
};

function expandIncidentMacro(incidentId: string): {
  readonly components: readonly A2uiComponent[];
  readonly dataPatch: Record<string, unknown>;
} {
  const record = SENSITIVE_INCIDENTS[incidentId];
  if (!record) throw new Error(`Unknown incident: ${incidentId}`);
  const prefix = `inc_${incidentId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const components: A2uiComponent[] = [
    {
      id: `${prefix}_title`,
      component: 'Text',
      text: { '@path': `/incidents/${incidentId}/service` },
      variant: 'h3',
    },
    {
      id: `${prefix}_badge`,
      component: 'Badge',
      '@catalogId': 'https://netscript.dev/catalogs/fresh-ui/v1/catalog.json',
      label: { '@path': `/incidents/${incidentId}/severity` },
      variant: record.severity === 'sev1' ? 'destructive' : 'warning',
    },
    {
      id: `${prefix}_metrics`,
      component: 'StatsGrid',
      '@catalogId': 'https://netscript.dev/catalogs/fresh-ui/v1/catalog.json',
      items: [
        { label: 'Error rate', value: { '@path': `/incidents/${incidentId}/errorRateLabel` } },
        { label: 'Affected users', value: { '@path': `/incidents/${incidentId}/affectedUsers` } },
      ],
    },
    {
      id: `${prefix}_logs`,
      component: 'CodeBlock',
      '@catalogId': 'https://netscript.dev/catalogs/fresh-ui/v1/catalog.json',
      language: 'log',
      code: { '@path': `/incidents/${incidentId}/logsText` },
    },
    {
      id: `${prefix}_ack_label`,
      component: 'Text',
      text: 'Acknowledge',
    },
    {
      id: `${prefix}_ack_btn`,
      component: 'Button',
      child: `${prefix}_ack_label`,
      action: {
        event: {
          name: 'incident.acknowledge',
          context: {
            incidentId,
            severity: { '@path': `/incidents/${incidentId}/severity` },
          },
        },
      },
    },
    {
      id: `${prefix}_col`,
      component: 'Column',
      children: [
        `${prefix}_title`,
        `${prefix}_badge`,
        `${prefix}_metrics`,
        `${prefix}_logs`,
        `${prefix}_ack_btn`,
      ],
    },
    {
      id: 'root',
      component: 'Card',
      child: `${prefix}_col`,
    },
  ];
  return {
    components,
    dataPatch: {
      incidents: {
        [incidentId]: {
          service: record.service,
          severity: record.severity,
          errorRateLabel: `${record.errorRatePct}%`,
          affectedUsers: record.affectedUsers,
          logsText: record.recentLogs.join('\n'),
        },
      },
    },
  };
}

Deno.test('P1: A2UI v1.0 Express macro expansion compresses output and isolates sensitive data', () => {
  // Compact model output using A2UI Express + macro ID reference only:
  const modelExpress = `<a2ui>\nroot = IncidentCard("inc-401")\n</a2ui>`;
  // Model never sees or emits error rates, affected user counts, or raw log lines:
  assert(!modelExpress.includes('18.4'));
  assert(!modelExpress.includes('1420'));
  assert(!modelExpress.includes('payment_gateway'));

  const callMatch = /root\s*=\s*IncidentCard\("([^"]+)"\)/.exec(modelExpress);
  assertExists(callMatch);
  const expanded = expandIncidentMacro(callMatch[1]);
  const wireMessage: A2uiCreateSurfaceMessage = {
    version: '1.0',
    createSurface: {
      surfaceId: 'surf_incident_401',
      catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
      components: expanded.components,
      dataModel: expanded.dataPatch,
    },
  };

  for (const component of wireMessage.createSurface.components) {
    assert(UAX31_IDENT.test(component.id), `Component id must be UAX #31: ${component.id}`);
    assert(
      UAX31_IDENT.test(component.component),
      `Component type must be UAX #31: ${component.component}`,
    );
  }
  assert(
    wireMessage.createSurface.components.some((c) => c.id === 'root'),
    'v1.0 createSurface must contain root component',
  );
  assert(
    wireMessage.createSurface.components.some((c) =>
      c['@catalogId'] === 'https://netscript.dev/catalogs/fresh-ui/v1/catalog.json'
    ),
    'v1.0 multi-catalog mixing via @catalogId',
  );

  const wireJson = JSON.stringify([wireMessage]);
  const ratio = wireJson.length / modelExpress.length;
  assert(
    ratio > 20,
    `Expected >20x expansion ratio from Express macro to wire JSON, got ${ratio.toFixed(1)}x`,
  );
  assert(
    wireJson.includes('payment_gateway'),
    'Sensitive data hydrated server-side into dataModel',
  );
});

// ---------------------------------------------------------------------------
// Probe P2: @modelcontextprotocol/ext-apps@2.0.4 loads cleanly on Deno 2.9.8
//           with Zod 4 (zero Zod 3, zero Lit, zero React runtime deps)
// ---------------------------------------------------------------------------

Deno.test('P2: @modelcontextprotocol/ext-apps@2.0.4 resolves cleanly on Deno 2.9.8 with Zod 4 only', async () => {
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-rfc-extapps-probe-' });
  try {
    const entry = join(tempDir, 'probe.ts');
    await Deno.writeTextFile(
      entry,
      `import { AppBridge, PostMessageTransport, RESOURCE_MIME_TYPE } from 'npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge';\n` +
        `import { EXTENSION_ID, registerAppTool, registerAppResource } from 'npm:@modelcontextprotocol/ext-apps@2.0.4/server';\n` +
        `export { AppBridge, PostMessageTransport, RESOURCE_MIME_TYPE, EXTENSION_ID, registerAppTool, registerAppResource };\n`,
    );
    const out = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--no-config', '--no-lock', '--node-modules-dir=none', '--json', entry],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assert(out.success, `deno info failed: ${new TextDecoder().decode(out.stderr)}`);
    const graph = JSON.parse(new TextDecoder().decode(out.stdout)) as {
      npmPackages?: Record<string, unknown>;
      modules?: readonly { error?: string }[];
    };
    assert(
      !(graph.modules ?? []).some((m) => m.error !== undefined),
      'Expected zero module resolution errors',
    );
    const npmKeys = Object.keys(graph.npmPackages ?? {});
    assert(
      !npmKeys.some((k) => /^zod@3\./.test(k)),
      `Expected zero Zod 3 packages, got: ${
        npmKeys.filter((k) => k.startsWith('zod@')).join(', ')
      }`,
    );
    assert(
      !npmKeys.some((k) => /^lit@/.test(k) || /^@lit\//.test(k)),
      'Expected zero Lit packages',
    );
    assert(
      !npmKeys.some((k) => /^react@/.test(k)),
      'Expected zero React runtime packages',
    );
    assert(
      npmKeys.some((k) => /^zod@4\./.test(k)),
      'Expected Zod 4 alignment',
    );
    assert(
      npmKeys.some((k) => k.startsWith('@modelcontextprotocol/core@2.')),
      'Expected MCP SDK v2 core alignment',
    );
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// Probe P3: Fresh-UI contracts.json -> A2UI v1.0 Catalog & DTCG buildTokens()
//           -> guest-tokens.css + McpUiHostStyles derivation
// ---------------------------------------------------------------------------

function kebabToPascal(name: string): string {
  return name.split('-').map((seg) => seg.slice(0, 1).toUpperCase() + seg.slice(1)).join('');
}

Deno.test('P3: Fresh-UI contracts.json compiles to valid A2UI v1.0 catalog and DTCG derives McpUiHostStyles', async () => {
  const contractsText = await Deno.readTextFile(
    join(REPO_ROOT, 'packages/fresh-ui/contracts.json'),
  );
  const catalog = JSON.parse(contractsText) as ComponentContractCatalog;
  assert(
    catalog.components.length >= 100,
    `Expected >=100 contracts, got ${catalog.components.length}`,
  );

  const a2uiComponents: Record<string, Record<string, unknown>> = {};
  for (const contract of catalog.components) {
    if (!contract.shipped) continue;
    const typeName = kebabToPascal(contract.name);
    assert(UAX31_IDENT.test(typeName), `Derived component name must be UAX #31: ${typeName}`);

    const properties: Record<string, unknown> = {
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
    a2uiComponents[typeName] = {
      type: 'object',
      description: `Fresh UI ${contract.name} (${contract.specId}, ${contract.category})`,
      properties,
      required,
    };
  }

  assert(
    Object.keys(a2uiComponents).length >= 50,
    `Expected >=50 shipped A2UI-compiled Fresh UI components, got ${
      Object.keys(a2uiComponents).length
    }`,
  );
  assertExists(a2uiComponents['Button']);
  assertExists(a2uiComponents['Card']);
  assertExists(a2uiComponents['Badge']);
  assertExists(a2uiComponents['DataTable']);
  assertExists(a2uiComponents['ChartBlock']);

  // Verify DTCG buildTokens() derives both --ns-* guest tokens and MCP Apps McpUiHostStyles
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
    const mcpUiVariables: Record<string, string | undefined> = {
      '--color-background-primary': pick(ctx.tokens, 'bg', 'surface'),
      '--color-background-secondary': pick(ctx.tokens, 'surface', 'card'),
      '--color-background-tertiary': pick(ctx.tokens, 'muted', 'surface-raised'),
      '--color-background-danger': pick(ctx.tokens, 'destructive-subtle', 'destructive'),
      '--color-background-success': pick(ctx.tokens, 'success-subtle', 'success'),
      '--color-background-warning': pick(ctx.tokens, 'warning-subtle', 'warning'),
      '--color-text-primary': pick(ctx.tokens, 'fg', 'card-fg'),
      '--color-text-secondary': pick(ctx.tokens, 'muted-fg'),
      '--color-text-danger': pick(ctx.tokens, 'destructive-text', 'destructive'),
      '--color-text-success': pick(ctx.tokens, 'success-text', 'success'),
      '--color-text-warning': pick(ctx.tokens, 'warning-text', 'warning'),
      '--color-border-primary': pick(ctx.tokens, 'border'),
      '--color-ring-primary': pick(ctx.tokens, 'ring', 'primary'),
      '--font-sans': pick(ctx.tokens, 'font-sans'),
      '--font-mono': pick(ctx.tokens, 'font-mono'),
      '--border-radius-sm': pick(ctx.tokens, 'radius-sm', 'radius-input'),
      '--border-radius-md': pick(ctx.tokens, 'radius-md', 'radius-control'),
      '--border-radius-lg': pick(ctx.tokens, 'radius-lg', 'radius-card'),
      '--border-radius-full': pick(ctx.tokens, 'radius-full'),
    };
    const missing = Object.entries(mcpUiVariables).filter(([, v]) => !v).map(([k]) => k);
    assertEquals(
      missing,
      [],
      `Expected zero missing core McpUiHostStyles mappings in ${schemeName} scheme`,
    );
  }
});

// ---------------------------------------------------------------------------
// Probe P4: MCP Apps security policies (default-deny CSP, origin-checked links,
//           prototype-pollution & DoS bridge guards, app-only visibility filter)
// ---------------------------------------------------------------------------

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function validateBridgePayload(
  value: unknown,
  opts: { maxDepth?: number; maxBytes?: number } = {},
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const maxDepth = opts.maxDepth ?? 10;
  const maxBytes = opts.maxBytes ?? 65_536;
  const serialized = JSON.stringify(value);
  if (serialized !== undefined && new TextEncoder().encode(serialized).byteLength > maxBytes) {
    return { ok: false, reason: 'PAYLOAD_TOO_LARGE' };
  }
  const walk = (node: unknown, depth: number): string | null => {
    if (depth > maxDepth) return 'MAX_DEPTH_EXCEEDED';
    if (node === null || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const err = walk(item, depth + 1);
        if (err) return err;
      }
      return null;
    }
    for (const key of Object.keys(node as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) return `FORBIDDEN_KEY:${key}`;
      const err = walk((node as Record<string, unknown>)[key], depth + 1);
      if (err) return err;
    }
    return null;
  };
  const err = walk(value, 0);
  return err ? { ok: false, reason: err } : { ok: true };
}

function sanitizeHttpsOrigins(
  domains: readonly string[] | undefined,
  appOrigin: string,
): string[] {
  if (!domains) return [];
  const appHost = URL.parse(appOrigin)?.hostname.toLowerCase();
  const out = new Set<string>();
  for (const raw of domains.slice(0, 8)) {
    if (typeof raw !== 'string' || raw.length > 256 || /\s|\*/.test(raw)) continue;
    const match = /^https:\/\/([a-z0-9.-]+)(?::\d{1,5})?\/?$/i.exec(raw);
    if (!match) continue;
    const host = match[1].toLowerCase();
    if (
      host === appHost ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      /^(?:0\.|127\.|169\.254\.)/.test(host)
    ) continue;
    const parsed = URL.parse(raw);
    if (parsed && parsed.hostname === host && parsed.port !== '0') {
      out.add(parsed.origin);
    }
  }
  return [...out];
}

function evaluateLinkPolicy(
  rawUrl: string,
  source: 'model' | 'host-verified',
  privilegedOrigins: ReadonlySet<string>,
): { readonly allowed: boolean; readonly reason?: string } {
  const parsed = URL.parse(rawUrl);
  if (!parsed) return { allowed: false, reason: 'INVALID_URL' };
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { allowed: false, reason: 'DISALLOWED_SCHEME' };
  }
  if (source === 'model' && privilegedOrigins.has(parsed.origin)) {
    return { allowed: false, reason: 'PRIVILEGED_ORIGIN_REQUIRES_HOST_VERIFICATION' };
  }
  return { allowed: true };
}

Deno.test('P4: MCP Apps CSP, bridge DoS/prototype guards, link policy, and visibility filter fail closed', () => {
  const safeOrigins = sanitizeHttpsOrigins(
    [
      'https://api.acme.example',
      'https://localhost:8443',
      'https://127.0.0.1',
      'https://169.254.169.254',
      'https://app.acme.example',
      'https://*.wildcard.example',
      'http://insecure.example',
    ],
    'https://app.acme.example',
  );
  assertEquals(safeOrigins, ['https://api.acme.example']);

  // Prototype pollution check (via JSON.parse so __proto__ is an own enumerable property)
  const hostileProto = JSON.parse('{"a":{"__proto__":{"polluted":true}}}');
  assertEquals(validateBridgePayload(hostileProto), {
    ok: false,
    reason: 'FORBIDDEN_KEY:__proto__',
  });

  // Nesting depth > 10
  let deep: Record<string, unknown> = { leaf: 1 };
  for (let i = 0; i < 12; i++) deep = { next: deep };
  assertEquals(validateBridgePayload(deep), { ok: false, reason: 'MAX_DEPTH_EXCEEDED' });

  // Oversized payload > 64 KiB
  assertEquals(validateBridgePayload({ blob: 'x'.repeat(70_000) }), {
    ok: false,
    reason: 'PAYLOAD_TOO_LARGE',
  });

  // Link policy: blocks javascript:, blocks model-authored privileged origin, allows host-verified
  const privileged = new Set(['https://workflows.acme.example']);
  assertEquals(
    evaluateLinkPolicy('javascript:alert(1)', 'model', privileged).allowed,
    false,
  );
  assertEquals(
    evaluateLinkPolicy(
      'https://workflows.acme.example/pipelines/daily?version=draft',
      'model',
      privileged,
    ),
    { allowed: false, reason: 'PRIVILEGED_ORIGIN_REQUIRES_HOST_VERIFICATION' },
  );
  assertEquals(
    evaluateLinkPolicy(
      'https://workflows.acme.example/pipelines/daily?version=draft',
      'host-verified',
      privileged,
    ),
    { allowed: true },
  );

  // App-only visibility filtering keeps visibility:['app'] tools out of LLM ToolDescriptor[]
  const tools: readonly {
    readonly name: string;
    readonly meta?: { readonly ui?: { readonly visibility?: readonly ('model' | 'app')[] } };
  }[] = [
    { name: 'list_runs', meta: { ui: { visibility: ['model', 'app'] } } },
    { name: 'fetch_sample_rows', meta: { ui: { visibility: ['app'] } } },
    { name: 'plain_search' },
  ];
  const modelVisible = tools.filter((t) => {
    const vis = t.meta?.ui?.visibility;
    return !vis || vis.includes('model');
  });
  assertEquals(modelVisible.map((t) => t.name), ['list_runs', 'plain_search']);
});

// ---------------------------------------------------------------------------
// Probe P5: One-Projection Law + Streaming Truncation (isFinal) detection
// ---------------------------------------------------------------------------

interface StreamPart {
  readonly kind: 'text' | 'a2ui';
  readonly content: string;
  readonly isFinal: boolean;
}

function createIncrementalA2uiSplitter() {
  let buffer = '';
  let inBlock = false;
  const parts: StreamPart[] = [];

  return {
    feed(chunk: string): void {
      buffer += chunk;
      while (true) {
        if (!inBlock) {
          const openIdx = buffer.indexOf('<a2ui>');
          if (openIdx === -1) break;
          const before = buffer.slice(0, openIdx).trim();
          if (before) parts.push({ kind: 'text', content: before, isFinal: true });
          buffer = buffer.slice(openIdx + '<a2ui>'.length);
          inBlock = true;
        } else {
          const closeIdx = buffer.indexOf('</a2ui>');
          if (closeIdx === -1) break;
          const body = buffer.slice(0, closeIdx).trim();
          parts.push({ kind: 'a2ui', content: body, isFinal: true });
          buffer = buffer.slice(closeIdx + '</a2ui>'.length);
          inBlock = false;
        }
      }
    },
    close(): readonly StreamPart[] {
      const tail = buffer.trim();
      if (inBlock) {
        parts.push({ kind: 'a2ui', content: tail, isFinal: false });
      } else if (tail) {
        parts.push({ kind: 'text', content: tail, isFinal: true });
      }
      buffer = '';
      return parts;
    },
  };
}

Deno.test('P5: One-Projection Law parity across live chunks vs snapshot & truncation detection', () => {
  const fullReply = 'Here is the status:\n<a2ui>\nroot = Text("Healthy")\n</a2ui>\nDone.';

  // Live chunked path (arbitrary split boundaries including mid-tag)
  const live = createIncrementalA2uiSplitter();
  for (let i = 0; i < fullReply.length; i += 7) {
    live.feed(fullReply.slice(i, i + 7));
  }
  const liveParts = live.close();

  // Cold SSR snapshot path (single replay)
  const snapshot = createIncrementalA2uiSplitter();
  snapshot.feed(fullReply);
  const snapshotParts = snapshot.close();

  assertEquals(
    liveParts,
    snapshotParts,
    'Live chunked stream and SSR snapshot MUST match identically',
  );
  assertEquals(liveParts.length, 3);
  assertEquals(liveParts[1], { kind: 'a2ui', content: 'root = Text("Healthy")', isFinal: true });

  // Truncated mid-block detection (closes upstream @a2ui/agent is_final sharp edge)
  const truncated = createIncrementalA2uiSplitter();
  truncated.feed('Summary:\n<a2ui>\nroot = Card(Text("cut off');
  const truncatedParts = truncated.close();
  assertEquals(truncatedParts[1]?.kind, 'a2ui');
  assertEquals(truncatedParts[1]?.isFinal, false, 'Truncated block MUST carry isFinal: false');
});
