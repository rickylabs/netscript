/**
 * Authoring helpers: `defineFrontend` compiles a keyed definition into one validated, frozen `app`
 * envelope, and `defineAppDescriptor` builds one validated descriptor.
 *
 * @module
 */

import {
  assertContributionKey,
  assertContributionOrder,
  CONTRIBUTION_ID_PATTERN,
  ContributionContractError,
} from '@netscript/devtools-core';
import {
  APP_FAMILY,
  type AppContributionBase,
  type AppContributionEnvelope,
  type FrontendBudgets,
  type FrontendRequires,
} from './app-family.ts';
import type {
  AppDescriptorContribution,
  DescriptorSchema,
  DescriptorTabSpec,
} from './descriptor.ts';
import type {
  AppContributionKind,
  IslandContribution,
  NavContribution,
  ProcedureContribution,
  RouteContribution,
} from './kinds.ts';
import type { AppZoneId, ZoneContribution } from './zones.ts';

/**
 * The keyed authoring form of one plugin's `app` contributions. Each list holds one kind; there
 * is no catch-all contribution list.
 */
export interface FrontendDefinition {
  /** Canonical plugin kind: `'workers'`. */
  readonly pluginKind: string;
  /** Preferred mount base, starting with `/`; the host validates it into the `mountId`. */
  readonly base?: string;
  /** Pages. */
  readonly routes?: readonly RouteContribution[];
  /** Typed zone views. */
  readonly zones?: readonly ZoneContribution[];
  /** Schema-driven descriptors. */
  readonly descriptors?: readonly AppDescriptorContribution[];
  /** Client islands. */
  readonly islands?: readonly IslandContribution[];
  /** Navigation entries. */
  readonly nav?: readonly NavContribution[];
  /** Gateway procedure grants. */
  readonly procedures?: readonly ProcedureContribution[];
  /** Host capabilities the contributions need. */
  readonly requires?: FrontendRequires;
  /** `app` budgets. */
  readonly budgets?: FrontendBudgets;
}

const GROUP_KINDS = [
  ['routes', 'route'],
  ['zones', 'zone'],
  ['descriptors', 'descriptor'],
  ['islands', 'island'],
  ['nav', 'nav'],
  ['procedures', 'procedure'],
] as const satisfies readonly (readonly [keyof FrontendDefinition, AppContributionKind])[];

/**
 * Compile a keyed definition into one frozen `app` envelope. Contributions are emitted grouped by
 * kind (routes, zones, descriptors, islands, nav, procedures), in authored order within a group.
 *
 * @param definition The keyed authoring form.
 * @returns A frozen {@linkcode AppContributionEnvelope} with `contract` set to `APP_FAMILY`.
 * @throws {ContributionContractError} When the plugin kind, base, a contribution's kind, id,
 *   payload major, or order hint, an id repeated within the envelope, or a budget is invalid.
 *
 * @example A plugin with one route and one nav entry
 * ```ts
 * import { defineFrontend } from '@netscript/plugin-frontend-core';
 *
 * export const workersFrontend = defineFrontend({
 *   pluginKind: 'workers',
 *   base: '/workers',
 *   routes: [{
 *     kind: 'route',
 *     id: 'jobs',
 *     apiMajor: 1,
 *     title: 'Background Jobs',
 *     routePattern: '/jobs',
 *     loaderExport: './frontend/loaders/jobs',
 *     viewExport: './frontend/routes/jobs',
 *   }],
 *   nav: [{
 *     kind: 'nav',
 *     id: 'jobs-link',
 *     apiMajor: 1,
 *     title: 'Jobs',
 *     zone: 'app.nav.sidebar/v1',
 *     label: 'Jobs',
 *     target: { kind: 'route', routeId: 'jobs' },
 *   }],
 *   requires: { procedures: ['getJob'] },
 *   budgets: { initialJsKb: 12, islands: 0 },
 * });
 * console.log(workersFrontend.contract, workersFrontend.contributions.length);
 * ```
 */
export function defineFrontend(definition: FrontendDefinition): AppContributionEnvelope {
  if (!CONTRIBUTION_ID_PATTERN.test(definition.pluginKind)) {
    throw invalid(
      `pluginKind "${definition.pluginKind}" must match ${CONTRIBUTION_ID_PATTERN}`,
      definition.pluginKind,
    );
  }
  if (definition.base !== undefined && !definition.base.startsWith('/')) {
    throw invalid(`base "${definition.base}" must start with "/"`, definition.pluginKind);
  }

  const contributions: AppContributionBase[] = [];
  const ids = new Set<string>();
  for (const [group, kind] of GROUP_KINDS) {
    for (const contribution of definition[group] ?? []) {
      if (contribution.kind !== kind) {
        throw invalid(
          `"${contribution.id}" is listed under ${group} but declares kind "${contribution.kind}"`,
          contribution.id,
        );
      }
      assertBase(contribution);
      if (ids.has(contribution.id)) {
        throw new ContributionContractError(
          'duplicate-contribution-id',
          `contribution id "${contribution.id}" appears more than once in plugin "${definition.pluginKind}"`,
          contribution.id,
        );
      }
      ids.add(contribution.id);
      contributions.push(contribution);
    }
  }
  assertBudgets(definition.budgets, definition.pluginKind);

  return Object.freeze({
    contract: APP_FAMILY,
    pluginKind: definition.pluginKind,
    ...(definition.base === undefined ? {} : { base: definition.base }),
    contributions: Object.freeze(contributions),
    ...(definition.requires === undefined ? {} : { requires: definition.requires }),
    ...(definition.budgets === undefined ? {} : { budgets: definition.budgets }),
  });
}

/** Input to {@linkcode defineAppDescriptor}: a descriptor without its `kind`. */
export type AppDescriptorInput<Z extends AppZoneId, S extends DescriptorSchema> = Omit<
  AppDescriptorContribution<Z, S>,
  'kind'
>;

/**
 * Build one frozen `descriptor` contribution. The schema object is kept by reference and is not
 * frozen.
 *
 * @param input The descriptor fields without `kind`.
 * @returns A frozen {@linkcode AppDescriptorContribution} with `kind: 'descriptor'`.
 * @throws {ContributionContractError} When the id, payload major, order hint, schema, or a tab is
 *   invalid.
 *
 * @example A webhook endpoint descriptor
 * ```ts
 * import { defineAppDescriptor } from '@netscript/plugin-frontend-core';
 * import { z } from 'zod';
 *
 * export const webhookEndpoint = defineAppDescriptor({
 *   id: 'webhook-endpoint',
 *   apiMajor: 1,
 *   title: 'Webhook Endpoint',
 *   zone: 'pipeline.inspector.sections/v1',
 *   order: 10,
 *   schema: z.object({
 *     endpointUrl: z.string().url().meta({ 'x-ns-ui': { title: 'Endpoint URL', editable: true } }),
 *     apiToken: z.string().optional().meta({
 *       'x-ns-ui': { title: 'Bearer Token', secret: true, widget: 'secret-field' },
 *     }),
 *   }),
 *   tabs: [{
 *     id: 'live-payload',
 *     title: 'Live Payload',
 *     anchor: 'inspector/dock/v1',
 *     procedureId: 'getLivePayload',
 *   }],
 * });
 * console.log(webhookEndpoint.kind, webhookEndpoint.zone);
 * ```
 */
export function defineAppDescriptor<Z extends AppZoneId, S extends DescriptorSchema>(
  input: AppDescriptorInput<Z, S>,
): AppDescriptorContribution<Z, S> {
  assertBase(input);
  if (!isDescriptorSchema(input.schema)) {
    throw invalid(
      `descriptor "${input.id}" schema must be a Standard Schema or a JSON Schema object`,
      input.id,
    );
  }
  const tabIds = new Set<string>();
  for (const tab of input.tabs ?? []) {
    assertTab(input.id, tab);
    if (tabIds.has(tab.id)) {
      throw invalid(`descriptor "${input.id}" repeats tab id "${tab.id}"`, input.id);
    }
    tabIds.add(tab.id);
  }

  return Object.freeze({
    ...input,
    kind: 'descriptor' as const,
    ...(input.tabs === undefined
      ? {}
      : { tabs: Object.freeze(input.tabs.map((tab) => Object.freeze({ ...tab }))) }),
  });
}

function assertBase(contribution: AppContributionBase): void {
  assertContributionKey(contribution);
  assertContributionOrder(contribution.order, `${contribution.id}/v${contribution.apiMajor}`);
  if (typeof contribution.title !== 'string' || contribution.title.length === 0) {
    throw invalid(`contribution "${contribution.id}" needs a non-empty title`, contribution.id);
  }
}

function assertTab(descriptorId: string, tab: DescriptorTabSpec): void {
  if (!CONTRIBUTION_ID_PATTERN.test(tab.id)) {
    throw invalid(
      `descriptor "${descriptorId}" tab id "${tab.id}" must match ${CONTRIBUTION_ID_PATTERN}`,
      descriptorId,
    );
  }
  if (tab.anchor !== 'inspector/dock/v1') {
    throw invalid(
      `descriptor "${descriptorId}" tab "${tab.id}" must anchor to "inspector/dock/v1"`,
      descriptorId,
    );
  }
  if (typeof tab.procedureId !== 'string' || tab.procedureId.length === 0) {
    throw invalid(
      `descriptor "${descriptorId}" tab "${tab.id}" needs a procedureId`,
      descriptorId,
    );
  }
  for (const schema of [tab.inputSchema, tab.outputSchema]) {
    if (schema !== undefined && !isDescriptorSchema(schema)) {
      throw invalid(
        `descriptor "${descriptorId}" tab "${tab.id}" schemas must be Standard Schema or JSON Schema objects`,
        descriptorId,
      );
    }
  }
}

function assertBudgets(budgets: FrontendBudgets | undefined, pluginKind: string): void {
  for (const [name, value] of Object.entries(budgets ?? {})) {
    if (
      value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    ) {
      throw invalid(
        `budget "${name}" is ${value}; budgets are finite non-negative numbers`,
        pluginKind,
      );
    }
  }
}

function isDescriptorSchema(value: unknown): value is DescriptorSchema {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (!('~standard' in value)) return true;
  const standard = (value as { readonly '~standard': unknown })['~standard'];
  return typeof standard === 'object' && standard !== null && 'validate' in standard &&
    typeof standard.validate === 'function';
}

function invalid(message: string, subject: string): ContributionContractError {
  return new ContributionContractError('invalid-contribution', message, subject);
}
