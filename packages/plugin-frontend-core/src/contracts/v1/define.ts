/**
 * Authoring helpers: `defineFrontend` compiles a keyed definition into one validated, frozen `app`
 * envelope, and `defineAppDescriptor` builds one validated descriptor.
 *
 * @module
 */

import {
  assertContributionKey,
  assertContributionOrder,
  ContributionContractError,
  isContributionId,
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
  DescriptorTarget,
} from './descriptor.ts';
import type {
  AppContributionKind,
  IslandContribution,
  NavContribution,
  ProcedureContribution,
  RouteContribution,
} from './kinds.ts';
import { isPortableJson, isStandardSchema, snapshotAuthoring } from './snapshot.ts';
import type { ZoneContribution } from './zones.ts';

/**
 * The keyed authoring form of one plugin's `app` contributions. Each list holds one kind; there
 * is no catch-all contribution list.
 *
 * @example A keyed definition
 * ```ts
 * import { defineFrontend, type FrontendDefinition } from '@netscript/plugin-frontend-core';
 *
 * const definition: FrontendDefinition = {
 *   pluginKind: 'webhooks',
 *   base: '/webhooks',
 *   procedures: [{
 *     kind: 'procedure',
 *     id: 'list-endpoints',
 *     apiMajor: 1,
 *     title: 'List endpoints',
 *     procedureId: 'listEndpoints',
 *     owningService: 'webhooks',
 *   }],
 * };
 * console.log(defineFrontend(definition).contributions.length); // 1
 * ```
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
  /** Gateway procedure requests. */
  readonly procedures?: readonly ProcedureContribution[];
  /** Host capabilities the contributions request. */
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
 * Every authored value is snapshotted into frozen data before it is validated, so editing the
 * definition afterwards never changes the envelope. Standard Schema instances are the exception:
 * they are opaque and kept by reference, never copied or frozen.
 *
 * @param definition The keyed authoring form.
 * @returns A frozen {@linkcode AppContributionEnvelope} with `contract` set to `APP_FAMILY`.
 * @throws {ContributionContractError} When the plugin kind, base, a contribution's kind, id,
 *   payload major, order hint, kind-specific fields, an id repeated within the envelope, a
 *   procedure request, or a budget is invalid, or when authored data is not portable.
 *
 * @example A plugin with one route and one nav entry
 * ```ts
 * import { defineFrontend } from '@netscript/plugin-frontend-core';
 *
 * const workersFrontend = defineFrontend({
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
 *     budgets: { initialJsKb: 12 },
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
  const { pluginKind, base } = definition;
  if (!isContributionId(pluginKind)) {
    throw invalid(
      `pluginKind "${String(pluginKind)}" must be a lowercase slug`,
      String(pluginKind),
    );
  }
  if (base !== undefined && (typeof base !== 'string' || !base.startsWith('/'))) {
    throw invalid(`base "${String(base)}" must start with "/"`, pluginKind);
  }

  const contributions: AppContributionBase[] = [];
  const ids = new Set<string>();
  for (const [group, kind] of GROUP_KINDS) {
    for (const authored of definition[group] ?? []) {
      const contribution = snapshotAuthoring(
        authored as AppContributionBase & { readonly kind: string },
        pluginKind,
      );
      if (contribution.kind !== kind) {
        throw invalid(
          `"${contribution.id}" is listed under ${group} but declares kind "${contribution.kind}"`,
          contribution.id,
        );
      }
      assertBase(contribution);
      assertKindFields(contribution);
      if (ids.has(contribution.id)) {
        throw new ContributionContractError(
          'duplicate-contribution-id',
          `contribution id "${contribution.id}" appears more than once in plugin "${pluginKind}"`,
          contribution.id,
        );
      }
      ids.add(contribution.id);
      contributions.push(contribution);
    }
  }
  const requires = definition.requires === undefined
    ? undefined
    : snapshotAuthoring(definition.requires, pluginKind);
  assertRequires(requires, pluginKind);
  const budgets = definition.budgets === undefined
    ? undefined
    : snapshotAuthoring(definition.budgets, pluginKind);
  assertBudgets(budgets, pluginKind);

  return Object.freeze({
    contract: APP_FAMILY,
    pluginKind,
    ...(base === undefined ? {} : { base }),
    contributions: Object.freeze(contributions),
    ...(requires === undefined ? {} : { requires }),
    ...(budgets === undefined ? {} : { budgets }),
  });
}

/**
 * Input to {@linkcode defineAppDescriptor}: a descriptor without its `kind`.
 *
 * @example Build descriptor input separately
 * ```ts
 * import { type AppDescriptorInput, defineAppDescriptor, type DescriptorJsonSchema } from '@netscript/plugin-frontend-core';
 *
 * const input: AppDescriptorInput<'dataset.detail.panels/v1', DescriptorJsonSchema> = {
 *   id: 'retention',
 *   apiMajor: 1,
 *   title: 'Retention',
 *   zone: 'dataset.detail.panels/v1',
 *   schema: { type: 'object', properties: { days: { type: 'integer', minimum: 1 } } },
 * };
 * console.log(defineAppDescriptor(input).kind); // descriptor
 * ```
 */
export type AppDescriptorInput<Z extends DescriptorTarget, S extends DescriptorSchema> = Omit<
  AppDescriptorContribution<Z, S>,
  'kind'
>;

/**
 * Build one frozen `descriptor` contribution. The authored fields are snapshotted into frozen
 * data. A Standard Schema is opaque and kept by reference; it is never copied or frozen. A JSON
 * Schema must be portable JSON (plain objects, arrays, strings, finite numbers, booleans, and
 * `null`) and is snapshotted like any other authored data. Tab schemas follow the same rules.
 *
 * @param input The descriptor fields without `kind`.
 * @returns A frozen {@linkcode AppDescriptorContribution} with `kind: 'descriptor'`.
 * @throws {ContributionContractError} When the id, payload major, order hint, schema, or a tab is
 *   invalid, or when authored data is not portable.
 *
 * @example A webhook endpoint descriptor
 * ```ts
 * import { defineAppDescriptor } from '@netscript/plugin-frontend-core';
 * import { z } from 'zod';
 *
 * const webhookEndpoint = defineAppDescriptor({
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
export function defineAppDescriptor<Z extends DescriptorTarget, S extends DescriptorSchema>(
  input: AppDescriptorInput<Z, S>,
): AppDescriptorContribution<Z, S> {
  const snapshot = snapshotAuthoring(input, 'descriptor');
  const descriptor: AppDescriptorContribution = Object.freeze({
    ...snapshot,
    kind: 'descriptor' as const,
  });
  assertBase(descriptor);
  assertKindFields(descriptor);
  return descriptor as AppDescriptorContribution<Z, S>;
}

function assertBase(contribution: AppContributionBase): void {
  assertContributionKey(contribution);
  assertContributionOrder(contribution.order, `${contribution.id}/v${contribution.apiMajor}`);
  if (typeof contribution.title !== 'string' || contribution.title.length === 0) {
    throw invalid(`contribution "${contribution.id}" needs a non-empty title`, contribution.id);
  }
}

/** One kind's extra field check; it reads the snapshotted contribution's own fields. */
type KindFieldCheck = (contribution: AppContributionBase) => void;

/** Kind-specific field checks, keyed by kind; kinds without extra fields have no entry. */
const KIND_FIELD_CHECKS: ReadonlyMap<string, KindFieldCheck> = new Map<string, KindFieldCheck>([
  ['route', (route) => assertBudgets(ownField(route, 'budgets'), route.id)],
  ['island', (island) => assertModuleSpec(ownField(island, 'moduleSpec'), island.id)],
  [
    'descriptor',
    (descriptor) =>
      assertDescriptorFields(
        descriptor.id,
        ownField(descriptor, 'schema'),
        ownField(descriptor, 'tabs'),
      ),
  ],
]);

function assertKindFields(contribution: AppContributionBase & { readonly kind: string }): void {
  KIND_FIELD_CHECKS.get(contribution.kind)?.(contribution);
}

/** Read an own data field. Snapshots hold data properties only, so no getter can run. */
function ownField(value: object, name: string): unknown {
  return Object.getOwnPropertyDescriptor(value, name)?.value;
}

function assertModuleSpec(moduleSpec: unknown, islandId: string): void {
  if (typeof moduleSpec !== 'string' || !moduleSpec.startsWith('./')) {
    throw invalid(
      `island "${islandId}" needs a package-relative moduleSpec starting with "./"`,
      islandId,
    );
  }
}

function assertDescriptorFields(descriptorId: string, schema: unknown, tabs: unknown): void {
  if (!isDescriptorSchema(schema, true)) {
    throw invalid(
      `descriptor "${descriptorId}" schema must be a Standard Schema or a portable JSON Schema object`,
      descriptorId,
    );
  }
  if (tabs === undefined) return;
  if (!Array.isArray(tabs)) {
    throw invalid(`descriptor "${descriptorId}" tabs must be an array`, descriptorId);
  }
  const tabIds = new Set<string>();
  for (const tab of tabs) {
    const tabId = assertTab(descriptorId, tab);
    if (tabIds.has(tabId)) {
      throw invalid(`descriptor "${descriptorId}" repeats tab id "${tabId}"`, descriptorId);
    }
    tabIds.add(tabId);
  }
}

/** Check one tab and return its id. */
function assertTab(descriptorId: string, tab: unknown): string {
  if (typeof tab !== 'object' || tab === null) {
    throw invalid(`descriptor "${descriptorId}" tabs must be objects`, descriptorId);
  }
  const tabId = ownField(tab, 'id');
  if (!isContributionId(tabId)) {
    throw invalid(
      `descriptor "${descriptorId}" tab id "${String(tabId)}" must be a lowercase slug`,
      descriptorId,
    );
  }
  if (ownField(tab, 'anchor') !== 'inspector/dock/v1') {
    throw invalid(
      `descriptor "${descriptorId}" tab "${tabId}" must anchor to "inspector/dock/v1"`,
      descriptorId,
    );
  }
  const procedureId = ownField(tab, 'procedureId');
  if (typeof procedureId !== 'string' || procedureId.length === 0) {
    throw invalid(
      `descriptor "${descriptorId}" tab "${tabId}" needs a procedureId`,
      descriptorId,
    );
  }
  for (const schema of [ownField(tab, 'inputSchema'), ownField(tab, 'outputSchema')]) {
    if (schema !== undefined && !isDescriptorSchema(schema, false)) {
      throw invalid(
        `descriptor "${descriptorId}" tab "${tabId}" schemas must be Standard Schemas or portable JSON Schema objects`,
        descriptorId,
      );
    }
  }
  return tabId;
}

function assertRequires(requires: FrontendRequires | undefined, pluginKind: string): void {
  for (const procedure of requires?.procedures ?? []) {
    if (typeof procedure !== 'string' || procedure.length === 0) {
      throw invalid(
        `plugin "${pluginKind}" requests procedures by their non-empty contract name`,
        pluginKind,
      );
    }
  }
}

function assertBudgets(budgets: unknown, subject: string): void {
  if (budgets === undefined) return;
  if (typeof budgets !== 'object' || budgets === null || Array.isArray(budgets)) {
    throw invalid('budgets must be an object of named numbers', subject);
  }
  for (const [name, value] of Object.entries(budgets)) {
    if (
      value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    ) {
      throw invalid(
        `budget "${name}" is ${value}; budgets are finite non-negative numbers`,
        subject,
      );
    }
  }
}

/**
 * A snapshotted schema is a well-formed Standard Schema, or a portable JSON Schema object. The
 * Standard Schema discriminator is validated on its own terms; the JSON branch never sees one.
 */
function isDescriptorSchema(value: unknown, required: boolean): value is DescriptorSchema {
  if (value === undefined) return !required;
  if ((typeof value === 'object' || typeof value === 'function') && value !== null) {
    if ('~standard' in value) return isStandardSchema(value);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return isPortableJson(value);
}

function invalid(message: string, subject: string): ContributionContractError {
  return new ContributionContractError('invalid-contribution', message, subject);
}
