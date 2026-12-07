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
import { normalizeAgentUiUriKey } from '../../internal/agent-ui-uris.ts';
import {
  assertBudgets,
  assertKindFields,
  assertMountBase,
  assertRequires,
  describeValue,
  invalid,
} from './authoring-checks.ts';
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
  A2uiCatalogContribution,
  AppContributionKind,
  IslandContribution,
  McpAppResourceContribution,
  NavContribution,
  ProcedureContribution,
  RouteContribution,
} from './kinds.ts';
import { isDescriptorSchemaSlot, isPlainRecord, ownField, snapshotAuthoring } from './snapshot.ts';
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
  /** A2UI v1.0 catalog contributions. */
  readonly a2uiCatalogs?: readonly A2uiCatalogContribution[];
  /** Sandboxed `ui://` MCP App resource contributions. */
  readonly mcpAppResources?: readonly McpAppResourceContribution[];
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
  ['a2uiCatalogs', 'a2ui-catalog'],
  ['mcpAppResources', 'mcp-app-resource'],
] as const satisfies readonly (readonly [keyof FrontendDefinition, AppContributionKind])[];

/**
 * Compile a keyed definition into one frozen `app` envelope. Contributions are emitted grouped by
 * kind (routes, zones, descriptors, islands, nav, procedures, a2uiCatalogs, mcpAppResources), in
 * authored order within a group.
 *
 * Every authored value is read through own data properties and snapshotted into frozen plain
 * data before it is validated, so no getter runs and editing the definition afterwards never
 * changes the envelope. The one exception is a Standard Schema in a descriptor's schema slots
 * (`schema`, and each tab's `inputSchema` and `outputSchema`): it is opaque and kept by reference,
 * never copied or frozen. Anywhere else, a `~standard` key is ordinary data.
 *
 * @param definition The keyed authoring form.
 * @returns A frozen {@linkcode AppContributionEnvelope} with `contract` set to `APP_FAMILY`.
 * @throws {ContributionContractError} When the plugin kind, base path, a contribution's kind, id,
 *   payload major, order hint, kind-specific fields (including every module reference, which must
 *   be a package-relative path), an id repeated within the envelope, a procedure request, or a
 *   budget is invalid, or when authored data is not portable.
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
  if (!isPlainRecord(definition)) {
    throw invalid('a frontend definition must be a plain object');
  }
  const pluginKind = ownField(definition, 'pluginKind');
  if (!isContributionId(pluginKind)) {
    throw invalid(
      `pluginKind ${describeValue(pluginKind)} must be a lowercase slug`,
      typeof pluginKind === 'string' ? pluginKind : undefined,
    );
  }
  const authored: object = snapshotAuthoring(definition, pluginKind, isFrontendSchemaSlot);
  const base = ownField(authored, 'base');
  assertMountBase(base, pluginKind);

  const contributions: AppContributionBase[] = [];
  const ids = new Set<string>();
  const catalogUris = new Map<string, string>();
  const resourceUris = new Map<string, string>();
  for (const [group, kind] of GROUP_KINDS) {
    for (const contribution of readGroup(authored, group, kind, pluginKind)) {
      assertBase(contribution);
      assertKindFields(contribution);
      if (ids.has(contribution.id)) {
        throw new ContributionContractError(
          'duplicate-contribution-id',
          `contribution id "${contribution.id}" appears more than once in plugin "${pluginKind}"`,
          contribution.id,
        );
      }
      if (contribution.kind === 'a2ui-catalog') {
        const uri = ownField(contribution, 'catalogUri') as string;
        const uriKey = normalizeAgentUiUriKey(uri);
        const priorId = catalogUris.get(uriKey);
        if (priorId !== undefined) {
          throw invalid(
            `catalogUri "${uri}" is claimed by both "${priorId}" and "${contribution.id}" in plugin "${pluginKind}"; catalogUri values must be globally unique`,
            contribution.id,
          );
        }
        catalogUris.set(uriKey, contribution.id);
      } else if (contribution.kind === 'mcp-app-resource') {
        const uri = ownField(contribution, 'resourceUri') as string;
        const uriKey = normalizeAgentUiUriKey(uri);
        const priorId = resourceUris.get(uriKey);
        if (priorId !== undefined) {
          throw invalid(
            `resourceUri "${uri}" is claimed by both "${priorId}" and "${contribution.id}" in plugin "${pluginKind}"; resourceUri values must be globally unique`,
            contribution.id,
          );
        }
        resourceUris.set(uriKey, contribution.id);
      }
      ids.add(contribution.id);
      contributions.push(contribution);
    }
  }
  const requires = ownField(authored, 'requires');
  assertRequires(requires, pluginKind);
  const budgets = ownField(authored, 'budgets');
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
 * Read one snapshotted contribution group: absent, or a list of objects that each declare the
 * group's kind.
 */
function readGroup(
  authored: object,
  group: string,
  kind: AppContributionKind,
  pluginKind: string,
): readonly (AppContributionBase & { readonly kind: string })[] {
  const list = ownField(authored, group);
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    throw invalid(`plugin "${pluginKind}" ${group} must be a list`, pluginKind);
  }
  return list.map((item: unknown) => {
    if (!isPlainRecord(item)) {
      throw invalid(`plugin "${pluginKind}" ${group} must hold contribution objects`, pluginKind);
    }
    const declared = ownField(item, 'kind');
    if (declared !== kind) {
      const id = ownField(item, 'id');
      throw invalid(
        `${describeValue(id)} is listed under ${group} but declares kind ${
          describeValue(declared)
        }`,
        typeof id === 'string' ? id : pluginKind,
      );
    }
    return item as AppContributionBase & { readonly kind: string };
  });
}

/** A descriptor's schema slots, inside a frontend definition's `descriptors` list. */
function isFrontendSchemaSlot(path: readonly string[]): boolean {
  return path[0] === 'descriptors' && path[1] === '*' && isDescriptorSchemaSlot(path.slice(2));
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
 * Build one frozen `descriptor` contribution from a plain input object. The authored fields are
 * read through own data properties and snapshotted into frozen plain data. A Standard Schema in
 * `schema` or a tab's `inputSchema` or `outputSchema` is opaque and kept by reference; it is never
 * copied or frozen, and it must expose `~standard` and its fields as data or through its own
 * prototype. A JSON Schema must be portable JSON (plain objects, arrays, strings, finite numbers,
 * booleans, and `null`) and is snapshotted like any other authored data.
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
  if (!isPlainRecord(input)) {
    throw invalid('descriptor input must be a plain object');
  }
  const snapshot = snapshotAuthoring(input, 'descriptor', isDescriptorSchemaSlot);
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
