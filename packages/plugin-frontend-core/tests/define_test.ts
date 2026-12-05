import { assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { z } from 'zod';
import {
  APP_FAMILY,
  ContributionContractError,
  type ContributionContractErrorCode,
  defineAppDescriptor,
  defineFrontend,
  type FrontendDefinition,
  type NavContribution,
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
