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
