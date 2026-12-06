/**
 * Compiled authoring fixtures from the frontend contribution RFC. Each fixture keeps the RFC's
 * shape; a contract change that breaks one of them fails type-checking here.
 */
import { assertEquals, assertThrows } from '@std/assert';
import { z } from 'zod';
import {
  APP_FAMILY,
  type AppContributionEnvelope,
  type AppZoneId,
  ContributionContractError,
  type ContributionEnvelope,
  defineAppDescriptor,
  defineFrontend,
  type DescriptorTarget,
  INSPECTOR_SECTIONS_TARGET,
  type IslandContribution,
  type RouteContribution,
  type ZoneContribution,
} from '../mod.ts';
import type { Equals } from './fixtures.ts';

// Guide step 1: a schema-only connector exports a descriptor with no view code.
const webhookEndpointDescriptor = defineAppDescriptor({
  id: 'webhook-endpoint',
  apiMajor: 1,
  title: 'Webhook Endpoint',
  zone: 'pipeline.inspector.sections/v1',
  order: 10,
  schema: z.object({
    endpointUrl: z.string().url().meta({
      'x-ns-ui': { title: 'Endpoint URL', editable: true, overridable: false },
    }),
    apiToken: z.string().optional().meta({
      'x-ns-ui': {
        title: 'Bearer Token',
        secret: true,
        widget: 'secret-field',
        editable: true,
      },
    }),
    headers: z.record(z.string(), z.string()).default({}).meta({
      'x-ns-ui': { widget: 'key-value-editor', editable: true },
    }),
  }),
  tabs: [
    {
      id: 'live-payload',
      title: 'Live Payload',
      anchor: 'inspector/dock/v1',
      procedureId: 'getLivePayload',
    },
  ],
});

// Guide step 1: the plugin's single frontend export, typed as the spine envelope.
const envelopes: readonly ContributionEnvelope[] = [
  {
    contract: { family: 'app', major: 1 },
    pluginKind: 'workers',
    base: '/plugins/workers',
    contributions: [
      webhookEndpointDescriptor,
      {
        kind: 'route',
        id: 'jobs',
        apiMajor: 1,
        title: 'Background Jobs',
        routePattern: '/jobs',
        loaderExport: './frontend/loaders/jobs',
        viewExport: './frontend/routes/jobs',
        cssExports: ['./frontend/routes/jobs.css'],
      },
    ],
    requires: { procedures: ['getJob', 'triggerJob'] },
    budgets: { initialJsKb: 12, islands: 2 },
  },
];

// Kind table: a route carries its own budgets.
const jobsRoute: RouteContribution = {
  kind: 'route',
  id: 'jobs',
  apiMajor: 1,
  title: 'Background Jobs',
  routePattern: '/jobs',
  loaderExport: './frontend/loaders/jobs',
  viewExport: './frontend/routes/jobs',
  cssExports: ['./frontend/routes/jobs.css'],
  budgets: { initialJsKb: 12, islands: 1 },
};

// Kind table: an island names its package subpath as `moduleSpec`, with a CSS subpath and a budget.
const jobTableIsland: IslandContribution = {
  kind: 'island',
  id: 'job-table',
  apiMajor: 1,
  title: 'Job table',
  moduleSpec: './frontend/islands/job-table',
  cssExports: ['./frontend/islands/job-table.css'],
  maxJsKb: 8,
};

// Kind table: a descriptor may target the inspector sections anchor.
const runConfiguration = defineAppDescriptor({
  id: 'run-configuration',
  apiMajor: 1,
  title: 'Run configuration',
  zone: INSPECTOR_SECTIONS_TARGET,
  schema: { type: 'object', properties: { retries: { type: 'integer', minimum: 0 } } },
});

// The inspector sections anchor is a descriptor target only, never a zone id.
const inspectorIsNotAZone: Equals<Extract<AppZoneId, 'inspector/sections/v1'>, never> = true;
const descriptorTargets: Equals<DescriptorTarget, AppZoneId | 'inspector/sections/v1'> = true;
// @ts-expect-error A zone contribution cannot target the descriptor-only inspector anchor.
type MisplacedZone = ZoneContribution<'inspector/sections/v1'>;

// The app family requests procedures by name; a DevTools procedure reference is the other family's form.
const appRequest: AppContributionEnvelope = {
  contract: APP_FAMILY,
  pluginKind: 'workers',
  contributions: [],
  requires: { procedures: ['getJob'] },
};
const devtoolsReference = {
  protocol: { family: 'netscript.devtools-data', major: 1 },
  id: 'workers:jobs',
  module: '@acme/plugin-workers/devtools',
  export: 'jobs',
  kind: 'read',
} as const;
const wrongFamilyForm: AppContributionEnvelope = {
  contract: APP_FAMILY,
  pluginKind: 'workers',
  contributions: [],
  // @ts-expect-error The app family requests procedures by name, not by DevTools reference.
  requires: { procedures: [devtoolsReference] },
};

Deno.test('RFC fixtures: the guide envelope, kind-table route, island, and descriptor compile and compose', () => {
  assertEquals([inspectorIsNotAZone, descriptorTargets], [true, true]);
  assertEquals(envelopes[0].contract, APP_FAMILY);
  assertEquals(appRequest.requires?.procedures, ['getJob']);
  assertEquals(wrongFamilyForm.contributions, []);
  const _misplaced: MisplacedZone | undefined = undefined;
  assertEquals(_misplaced, undefined);

  const frontend = defineFrontend({
    pluginKind: 'workers',
    base: '/plugins/workers',
    routes: [jobsRoute],
    descriptors: [webhookEndpointDescriptor, runConfiguration],
    islands: [jobTableIsland],
    requires: { procedures: ['getJob', 'triggerJob'] },
    budgets: { initialJsKb: 12, islands: 2 },
  });
  assertEquals(
    frontend.contributions.map((item) => (item as { readonly id: string }).id),
    ['jobs', 'webhook-endpoint', 'run-configuration', 'job-table'],
  );
  assertEquals(runConfiguration.zone, 'inspector/sections/v1');
  assertEquals((frontend.contributions[0] as RouteContribution).budgets, {
    initialJsKb: 12,
    islands: 1,
  });
});

Deno.test('RFC fixtures: route budgets, island moduleSpec, and procedure requests are validated', () => {
  const expectInvalid = (run: () => unknown) => {
    const error = assertThrows(run, ContributionContractError);
    assertEquals(error.code, 'invalid-contribution');
  };
  expectInvalid(() =>
    defineFrontend({ pluginKind: 'workers', routes: [{ ...jobsRoute, budgets: { cssKb: -1 } }] })
  );
  expectInvalid(() =>
    defineFrontend({
      pluginKind: 'workers',
      islands: [{ ...jobTableIsland, moduleSpec: 'frontend/islands/job-table' as never }],
    })
  );
  expectInvalid(() =>
    defineFrontend({ pluginKind: 'workers', requires: { procedures: ['getJob', ''] } })
  );
  expectInvalid(() =>
    defineFrontend({
      pluginKind: 'workers',
      requires: { procedures: [{ id: 'workers:jobs' }] } as never,
    })
  );
});
