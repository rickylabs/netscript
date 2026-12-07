import { assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { z } from 'zod';
import {
  type A2uiCatalogContribution,
  APP_FAMILY,
  ContributionContractError,
  type ContributionContractErrorCode,
  createRedactedSecretHandle,
  defineAppDescriptor,
  defineFrontend,
  type FrontendDefinition,
  type McpAppResourceContribution,
  type NavContribution,
  REDACTED_SECRET_SENTINEL,
  type RouteContribution,
  type ZoneContribution,
} from '../mod.ts';

const route: RouteContribution = {
  kind: 'route',
  id: 'jobs',
  apiMajor: 1,
  title: 'Jobs',
  routePattern: '/jobs',
  loaderExport: './frontend/loaders/jobs',
};
const zone: ZoneContribution<'run.detail.panels/v1'> = {
  kind: 'zone',
  id: 'run-jobs',
  apiMajor: 1,
  title: 'Jobs for this run',
  zone: 'run.detail.panels/v1',
  viewExport: './frontend/zones/run-jobs',
  order: -10,
};
const nav: NavContribution = {
  kind: 'nav',
  id: 'jobs-link',
  apiMajor: 1,
  title: 'Jobs',
  zone: 'app.nav.sidebar/v1',
  label: 'Jobs',
  target: { kind: 'route', routeId: 'jobs' },
};

function expectCode(code: ContributionContractErrorCode, run: () => unknown): void {
  const error = assertThrows(run, ContributionContractError);
  assertEquals(error.code, code);
}

Deno.test('defineFrontend: emits a frozen app envelope grouped by kind in authored order', () => {
  const envelope = defineFrontend({
    pluginKind: 'workers',
    base: '/workers',
    nav: [nav],
    zones: [zone],
    routes: [route],
    requires: { procedures: ['getJob'] },
    budgets: { initialJsKb: 12, islands: 0 },
  });
  assertStrictEquals(envelope.contract, APP_FAMILY);
  assertEquals(envelope.contributions.map((entry) => (entry as { id: string }).id), [
    'jobs',
    'run-jobs',
    'jobs-link',
  ]);
  assertEquals(Object.isFrozen(envelope), true);
  assertEquals(Object.isFrozen(envelope.contributions), true);
  assertEquals(envelope.base, '/workers');
  assertEquals(envelope.requires, { procedures: ['getJob'] });
});

Deno.test('defineFrontend: optional fields are omitted, not set to undefined', () => {
  const envelope = defineFrontend({ pluginKind: 'webhooks' });
  assertEquals(Object.keys(envelope).sort(), ['contract', 'contributions', 'pluginKind']);
  assertEquals(envelope.contributions, []);
});

Deno.test('defineFrontend: rejects invalid plugin kinds, bases, kinds, keys, orders, ids, and budgets', () => {
  expectCode('invalid-contribution', () => defineFrontend({ pluginKind: 'Workers' }));
  expectCode(
    'invalid-contribution',
    () => defineFrontend({ pluginKind: 'workers', base: 'workers' }),
  );
  expectCode(
    'invalid-contribution',
    () => defineFrontend({ pluginKind: 'workers', routes: [nav] } as unknown as FrontendDefinition),
  );
  expectCode(
    'invalid-contribution-id',
    () => defineFrontend({ pluginKind: 'workers', routes: [{ ...route, id: 'Jobs' }] }),
  );
  expectCode(
    'invalid-api-major',
    () => defineFrontend({ pluginKind: 'workers', routes: [{ ...route, apiMajor: 0 }] }),
  );
  expectCode(
    'order-out-of-range',
    () => defineFrontend({ pluginKind: 'workers', zones: [{ ...zone, order: 101 }] }),
  );
  expectCode(
    'invalid-contribution',
    () => defineFrontend({ pluginKind: 'workers', routes: [{ ...route, title: '' }] }),
  );
  expectCode(
    'duplicate-contribution-id',
    () => defineFrontend({ pluginKind: 'workers', routes: [route], nav: [{ ...nav, id: 'jobs' }] }),
  );
  expectCode(
    'invalid-contribution',
    () => defineFrontend({ pluginKind: 'workers', budgets: { initialJsKb: -1 } }),
  );
  expectCode(
    'invalid-contribution',
    () => defineFrontend({ pluginKind: 'workers', budgets: { cssKb: Number.POSITIVE_INFINITY } }),
  );
});

Deno.test('defineAppDescriptor: keeps the schema by reference and freezes the descriptor and tabs', () => {
  const schema = z.object({
    endpointUrl: z.string().url(),
    apiToken: z.string().optional(),
  });
  const descriptor = defineAppDescriptor({
    id: 'webhook-endpoint',
    apiMajor: 1,
    title: 'Webhook Endpoint',
    zone: 'pipeline.inspector.sections/v1',
    order: 10,
    schema,
    tabs: [{
      id: 'live-payload',
      title: 'Live Payload',
      anchor: 'inspector/dock/v1',
      procedureId: 'getLivePayload',
    }],
  });
  assertEquals(descriptor.kind, 'descriptor');
  assertStrictEquals(descriptor.schema, schema);
  assertEquals(Object.isFrozen(descriptor), true);
  assertEquals(Object.isFrozen(descriptor.tabs), true);
  assertEquals(Object.isFrozen(descriptor.tabs?.[0]), true);
  assertEquals(Object.isFrozen(schema), false);
  // The Standard Schema stays usable for the consumer's own validation.
  assertEquals(schema.safeParse({ endpointUrl: 'https://example.test/hook' }).success, true);
});

Deno.test('defineAppDescriptor: accepts a hand-written JSON Schema document', () => {
  const descriptor = defineAppDescriptor({
    id: 'retention',
    apiMajor: 2,
    title: 'Retention',
    zone: 'dataset.detail.panels/v1',
    schema: { type: 'object', properties: { days: { type: 'integer', minimum: 1 } } },
  });
  assertEquals(descriptor.apiMajor, 2);
});

Deno.test('defineAppDescriptor: rejects invalid schemas and tabs', () => {
  const base = {
    id: 'retention',
    apiMajor: 1,
    title: 'Retention',
    zone: 'dataset.detail.panels/v1',
    schema: { type: 'object' },
  } as const;
  const tab = {
    id: 'history',
    title: 'History',
    anchor: 'inspector/dock/v1',
    procedureId: 'getHistory',
  } as const;
  type Input = Parameters<typeof defineAppDescriptor>[0];
  expectCode(
    'invalid-contribution',
    () => defineAppDescriptor({ ...base, schema: [] } as unknown as Input),
  );
  expectCode(
    'invalid-contribution',
    () => defineAppDescriptor({ ...base, schema: null } as unknown as Input),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineAppDescriptor({ ...base, schema: { '~standard': { version: 1 } } } as unknown as Input),
  );
  expectCode(
    'invalid-contribution',
    () => defineAppDescriptor({ ...base, tabs: [{ ...tab, id: 'History' }] }),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineAppDescriptor(
        { ...base, tabs: [{ ...tab, anchor: 'inspector/side/v1' }] } as unknown as Input,
      ),
  );
  expectCode(
    'invalid-contribution',
    () => defineAppDescriptor({ ...base, tabs: [{ ...tab, procedureId: '' }] }),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineAppDescriptor(
        { ...base, tabs: [{ ...tab, outputSchema: 'json' }] } as unknown as Input,
      ),
  );
  expectCode('invalid-contribution', () => defineAppDescriptor({ ...base, tabs: [tab, tab] }));
  expectCode('order-out-of-range', () => defineAppDescriptor({ ...base, order: -101 }));
});

Deno.test('defineFrontend: snapshots contributions, requires, and budgets; later edits never reach the envelope', () => {
  const cssExports: `./${string}`[] = ['./frontend/routes/jobs.css'];
  const authoredRoute = { ...route, cssExports };
  const authoredNav = { ...nav, target: { kind: 'route' as const, routeId: 'jobs' } };
  const requires = { procedures: ['getJob'] };
  const budgets = { initialJsKb: 12 };
  const envelope = defineFrontend({
    pluginKind: 'workers',
    routes: [authoredRoute],
    nav: [authoredNav],
    requires,
    budgets,
  });

  (authoredRoute as { title: string }).title = 'Mutated';
  authoredRoute.cssExports.push('./frontend/routes/extra.css');
  (authoredNav.target as { routeId: string }).routeId = 'other';
  requires.procedures.push('deleteEverything');
  budgets.initialJsKb = 999;

  const [emittedRoute, emittedNav] = envelope.contributions as readonly [
    RouteContribution,
    NavContribution,
  ];
  assertEquals(emittedRoute.title, 'Jobs');
  assertEquals(emittedRoute.cssExports, ['./frontend/routes/jobs.css']);
  assertEquals(emittedNav.target, { kind: 'route', routeId: 'jobs' });
  assertEquals(envelope.requires?.procedures, ['getJob']);
  assertEquals(envelope.budgets?.initialJsKb, 12);
  for (
    const value of [
      emittedRoute,
      emittedRoute.cssExports,
      emittedNav.target,
      envelope.requires,
      envelope.requires?.procedures,
      envelope.budgets,
    ]
  ) {
    assertEquals(Object.isFrozen(value), true);
  }
});

Deno.test('defineAppDescriptor: snapshots a JSON Schema; keeps a Standard Schema by reference', () => {
  const jsonSchema = { type: 'object', properties: { days: { type: 'integer' } } };
  const descriptor = defineAppDescriptor({
    id: 'retention',
    apiMajor: 1,
    title: 'Retention',
    zone: 'dataset.detail.panels/v1',
    schema: jsonSchema,
  });
  jsonSchema.properties.days.type = 'string';
  assertEquals(descriptor.schema, { type: 'object', properties: { days: { type: 'integer' } } });
  assertEquals(Object.isFrozen(descriptor.schema), true);

  const standard = z.object({ days: z.number() });
  const withStandard = defineAppDescriptor({
    id: 'retention-standard',
    apiMajor: 1,
    title: 'Retention',
    zone: 'dataset.detail.panels/v1',
    schema: standard,
  });
  assertStrictEquals(withStandard.schema, standard);
});

Deno.test('defineAppDescriptor: a JSON Schema must be portable JSON in descriptor and tab schemas', () => {
  const base = {
    id: 'retention',
    apiMajor: 1,
    title: 'Retention',
    zone: 'dataset.detail.panels/v1',
  } as const;
  const tab = {
    id: 'history',
    title: 'History',
    anchor: 'inspector/dock/v1',
    procedureId: 'getHistory',
  } as const;
  const cyclic: Record<string, unknown> = { type: 'object' };
  cyclic.self = cyclic;
  const notPortable: readonly unknown[] = [
    new Map([['type', 'object']]),
    { type: 'object', default: new Date(0) },
    { type: 'number', maximum: Number.POSITIVE_INFINITY },
    { type: 'object', properties: undefined },
    { type: 'string', format: () => 'uri' },
    cyclic,
    Object.assign(Object.create({ inherited: true }), { type: 'object' }),
  ];
  for (const schema of notPortable) {
    expectCode('invalid-contribution', () => defineAppDescriptor({ ...base, schema } as never));
    expectCode(
      'invalid-contribution',
      () =>
        defineAppDescriptor(
          { ...base, schema: {}, tabs: [{ ...tab, inputSchema: schema }] } as never,
        ),
    );
    expectCode(
      'invalid-contribution',
      () =>
        defineAppDescriptor(
          { ...base, schema: {}, tabs: [{ ...tab, outputSchema: schema }] } as never,
        ),
    );
  }
  // The Standard Schema discriminator is validated on its own terms.
  const badStandard: readonly unknown[] = [
    { '~standard': { version: 1, vendor: 'x' } },
    { '~standard': { version: 2, vendor: 'x', validate: () => ({ value: 1 }) } },
    { '~standard': { version: 1, validate: () => ({ value: 1 }) } },
    { '~standard': null },
  ];
  for (const schema of badStandard) {
    expectCode('invalid-contribution', () => defineAppDescriptor({ ...base, schema } as never));
    expectCode(
      'invalid-contribution',
      () =>
        defineAppDescriptor(
          { ...base, schema: {}, tabs: [{ ...tab, inputSchema: schema }] } as never,
        ),
    );
  }
});

Deno.test('define: malformed budgets and tabs are contract errors, never silently accepted', () => {
  type Input = Parameters<typeof defineAppDescriptor>[0];
  const descriptor = {
    id: 'retention',
    apiMajor: 1,
    title: 'Retention',
    zone: 'dataset.detail.panels/v1',
    schema: { type: 'object' },
  } as const;
  for (const budgets of [5, 'small', ['initialJsKb'], null]) {
    expectCode(
      'invalid-contribution',
      () =>
        defineFrontend(
          {
            pluginKind: 'workers',
            routes: [{ ...route, budgets }],
          } as unknown as FrontendDefinition,
        ),
    );
    expectCode(
      'invalid-contribution',
      () => defineFrontend({ pluginKind: 'workers', budgets } as unknown as FrontendDefinition),
    );
  }
  for (const tabs of [{}, 'history', [null], ['history']]) {
    expectCode(
      'invalid-contribution',
      () => defineAppDescriptor({ ...descriptor, tabs } as unknown as Input),
    );
  }
});

Deno.test('defineFrontend: one id at two payload majors is a duplicate; a legacy variant needs its own id', () => {
  const error = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        routes: [{ ...route, apiMajor: 1 }, { ...route, apiMajor: 2 }],
      }),
    ContributionContractError,
  );
  assertEquals(error.code, 'duplicate-contribution-id');
  const legacy = { ...route, id: 'jobs-legacy', apiMajor: 1 };
  const current = { ...route, apiMajor: 2 };
  const envelope = defineFrontend({ pluginKind: 'workers', routes: [legacy, current] });
  assertEquals(envelope.contributions, [legacy, current]);
});

Deno.test('defineFrontend: compiles and freezes a2ui-catalog and mcp-app-resource contributions', () => {
  const connectDomains = ['https://assets.example.com', 'wss://realtime.example.com:8443'];
  const catalog: A2uiCatalogContribution = {
    kind: 'a2ui-catalog',
    id: 'workflow-cards',
    apiMajor: 1,
    title: 'Workflow Cards',
    catalogUri: 'https://netscript.dev/a2ui/workers/v1.0/catalog.json',
    catalogSchemaExport: './a2ui/catalog',
    macroExport: './a2ui/macros',
    rendererExport: './a2ui/renderer',
    metadata: {
      owner: 'workers-team',
      apiKey: createRedactedSecretHandle(true),
    },
  };
  const resource: McpAppResourceContribution = {
    kind: 'mcp-app-resource',
    id: 'diagram-editor',
    apiMajor: 1,
    title: 'Diagram Editor',
    resourceUri: 'ui://workers/diagram-editor',
    htmlAssetExport: './mcp-apps/editor',
    _meta: {
      ui: {
        csp: {
          connectDomains,
          resourceDomains: ['https://cdn.example.com', 'https://*.cloudflare.com'],
        },
        permissions: { clipboardWrite: {}, camera: true, microphone: false },
        prefersBorder: true,
        domain: 'sandbox.workers.example',
      },
    },
    procedureId: 'saveDiagram',
    owningService: 'workers',
    metadata: {
      webhookSecret: createRedactedSecretHandle(false),
    },
  };
  const envelope = defineFrontend({
    pluginKind: 'workers',
    routes: [route],
    a2uiCatalogs: [catalog],
    mcpAppResources: [resource],
  });
  connectDomains.push('https://evil.example.com');

  assertEquals(envelope.contributions.length, 3);
  assertEquals(
    envelope.contributions.map((item) => (item as { readonly kind: string }).kind),
    ['route', 'a2ui-catalog', 'mcp-app-resource'],
  );
  const emittedCatalog = envelope.contributions[1] as A2uiCatalogContribution;
  const emittedResource = envelope.contributions[2] as McpAppResourceContribution;
  assertEquals(Object.isFrozen(emittedCatalog), true);
  assertEquals(Object.isFrozen(emittedCatalog.metadata), true);
  assertEquals(Object.isFrozen(emittedResource), true);
  assertEquals(Object.isFrozen(emittedResource._meta?.ui?.csp?.connectDomains), true);
  assertEquals(emittedResource._meta?.ui?.csp?.connectDomains, [
    'https://assets.example.com',
    'wss://realtime.example.com:8443',
  ]);
});

Deno.test('defineFrontend: rejects invalid a2ui-catalog URIs, metadata, and unredacted secrets', () => {
  const validCatalog: A2uiCatalogContribution = {
    kind: 'a2ui-catalog',
    id: 'cards',
    apiMajor: 1,
    title: 'Cards',
    catalogUri: 'a2ui://workers/cards/v1',
    catalogSchemaExport: './a2ui/catalog',
  };
  for (
    const badUri of [
      'http://a2ui.org/catalog.json',
      'ui://workers/cards',
      'javascript:alert(1)',
      'data:application/json,{}',
      'file:///etc/passwd',
      'a2ui://',
      'https://',
      'a2ui://workers/../escape',
      'a2ui://workers/%2e%2e/escape',
      'https://a2ui.org/a/../b',
      'https://a2ui.org/catalog.json?x=1',
      'https://a2ui.org/catalog.json#frag',
      'https://user:pass@a2ui.org/catalog.json',
      'https://*.a2ui.org/catalog.json',
      'a2ui://workers/has space',
      'a2ui://workers/has%20space',
      '',
    ]
  ) {
    expectCode(
      'invalid-contribution',
      () =>
        defineFrontend({
          pluginKind: 'workers',
          a2uiCatalogs: [{ ...validCatalog, catalogUri: badUri as never }],
        }),
    );
  }
  expectCode(
    'invalid-contribution',
    () =>
      defineFrontend({
        pluginKind: 'workers',
        a2uiCatalogs: [{ ...validCatalog, metadata: ['not-a-record'] as never }],
      }),
  );

  const secretValue = 'sk-catalogsecret1234567890abcdef';
  const secretErr = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        a2uiCatalogs: [{ ...validCatalog, metadata: { apiKey: secretValue } }],
      }),
    ContributionContractError,
  );
  assertEquals(secretErr.code, 'invalid-contribution');
  assertEquals(secretErr.message.includes(secretValue), false);

  const smuggledErr = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        a2uiCatalogs: [{
          ...validCatalog,
          metadata: {
            apiKey: {
              __nsSecretHandle: true,
              sentinel: REDACTED_SECRET_SENTINEL,
              isSet: true,
              raw: secretValue,
            },
          },
        }],
      }),
    ContributionContractError,
  );
  assertEquals(smuggledErr.code, 'invalid-contribution');
  assertEquals(smuggledErr.message.includes(secretValue), false);
});

Deno.test('defineFrontend: rejects invalid mcp-app-resource URIs, CSP, permissions, bindings, and secrets', () => {
  const validResource: McpAppResourceContribution = {
    kind: 'mcp-app-resource',
    id: 'editor',
    apiMajor: 1,
    title: 'Editor',
    resourceUri: 'ui://workers/editor',
    htmlAssetExport: './mcp-apps/editor',
  };

  for (
    const badUri of [
      'https://workers.example/editor',
      'a2ui://workers/editor',
      'ui://',
      'ui://workers/../secret',
      'ui://workers/%2e%2e/secret',
      'ui://workers/editor?q=1',
      'ui://workers/editor#frag',
      'ui://workers/bad path',
      'ui://user@workers/editor',
      '',
    ]
  ) {
    expectCode(
      'invalid-contribution',
      () =>
        defineFrontend({
          pluginKind: 'workers',
          mcpAppResources: [{ ...validResource, resourceUri: badUri as never }],
        }),
    );
  }

  for (
    const badOrigin of [
      '*',
      "'self'",
      "'unsafe-inline'",
      'javascript:alert(1)',
      'data:text/html,hi',
      'ftp://files.example.com',
      'file:///etc/passwd',
      'https://*',
      'https://*.com',
      'https://*.127.0.0.1',
      'https://api.*.example.com',
      'https://api.example.com/path',
      'https://api.example.com?q=1',
      'https://api.example.com#frag',
      'https://user:pass@api.example.com',
      'https://a.com;script-src *',
      'https://a.com:0',
      'https://a.com:65536',
    ]
  ) {
    expectCode(
      'invalid-contribution',
      () =>
        defineFrontend({
          pluginKind: 'workers',
          mcpAppResources: [{
            ...validResource,
            _meta: { ui: { csp: { connectDomains: [badOrigin] } } },
          }],
        }),
    );
  }

  // Unknown _meta, _meta.ui, csp, and permission keys or non-empty permission objects fail closed
  const badMetas: readonly unknown[] = [
    { extra: true },
    { ui: { unknownKey: true } },
    { ui: { csp: { scriptSrc: ['https://cdn.example.com'] } } },
    { ui: { permissions: { clipboardRead: {} } } },
    { ui: { permissions: { usb: true } } },
    { ui: { permissions: { clipboardWrite: { extra: true } } } },
    { ui: { prefersBorder: 'yes' } },
    { ui: { domain: 'bad domain.example' } },
    { ui: { domain: 'sandbox.example;script-src' } },
  ];
  for (const badMeta of badMetas) {
    expectCode(
      'invalid-contribution',
      () =>
        defineFrontend({
          pluginKind: 'workers',
          mcpAppResources: [{ ...validResource, _meta: badMeta as never }],
        }),
    );
  }

  // Invalid procedure bindings (including whitespace-only) and raw .html htmlAssetExport fail closed
  expectCode(
    'invalid-contribution',
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [{ ...validResource, procedureId: '' }],
      }),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [{ ...validResource, procedureId: '   \t\n ' }],
      }),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [{ ...validResource, owningService: 'workers' }],
      }),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [{ ...validResource, procedureId: 'save', owningService: '' }],
      }),
  );
  expectCode(
    'invalid-contribution',
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [{ ...validResource, procedureId: 'save', owningService: '   ' }],
      }),
  );
  for (const rawHtmlRef of ['./mcp-apps/editor.html', './mcp-apps/editor.HTM'] as const) {
    expectCode(
      'invalid-contribution',
      () =>
        defineFrontend({
          pluginKind: 'workers',
          mcpAppResources: [{ ...validResource, htmlAssetExport: rawHtmlRef }],
        }),
    );
  }

  // Unredacted secret in metadata rejected without echoing value
  const secretToken = 'ghp_0123456789abcdef0123456789abcdef';
  const err = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [{ ...validResource, metadata: { notes: `token=${secretToken}` } }],
      }),
    ContributionContractError,
  );
  assertEquals(err.code, 'invalid-contribution');
  assertEquals(err.message.includes(secretToken), false);
});

Deno.test('defineFrontend: rejects duplicate catalogUri and duplicate resourceUri within one plugin', () => {
  const baseCatalog: A2uiCatalogContribution = {
    kind: 'a2ui-catalog',
    id: 'cards-primary',
    apiMajor: 1,
    title: 'Primary Cards',
    catalogUri: 'a2ui://workers/cards/v1',
    catalogSchemaExport: './a2ui/cards-primary',
  };
  const dupCatalog = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        a2uiCatalogs: [
          baseCatalog,
          {
            ...baseCatalog,
            id: 'cards-secondary',
            catalogSchemaExport: './a2ui/cards-secondary',
          },
        ],
      }),
    ContributionContractError,
  );
  assertEquals(dupCatalog.code, 'invalid-contribution');

  // Case-variant authority duplicates also collide per RFC 3986
  const dupCatalogCase = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        a2uiCatalogs: [
          { ...baseCatalog, catalogUri: 'https://Example.COM/catalog/v1.json' },
          {
            ...baseCatalog,
            id: 'cards-case',
            catalogUri: 'https://example.com/catalog/v1.json',
          },
        ],
      }),
    ContributionContractError,
  );
  assertEquals(dupCatalogCase.code, 'invalid-contribution');

  const baseResource: McpAppResourceContribution = {
    kind: 'mcp-app-resource',
    id: 'editor-primary',
    apiMajor: 1,
    title: 'Primary Editor',
    resourceUri: 'ui://workers/editor',
    htmlAssetExport: './mcp-apps/editor-primary',
  };
  const dupResource = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [
          baseResource,
          {
            ...baseResource,
            id: 'editor-secondary',
            htmlAssetExport: './mcp-apps/editor-secondary',
          },
        ],
      }),
    ContributionContractError,
  );
  assertEquals(dupResource.code, 'invalid-contribution');

  const dupResourceCase = assertThrows(
    () =>
      defineFrontend({
        pluginKind: 'workers',
        mcpAppResources: [
          { ...baseResource, resourceUri: 'ui://Workers/editor' },
          { ...baseResource, id: 'editor-case', resourceUri: 'ui://workers/editor' },
        ],
      }),
    ContributionContractError,
  );
  assertEquals(dupResourceCase.code, 'invalid-contribution');
});
