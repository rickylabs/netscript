/**
 * Checks that messages use only what the active catalogs declare.
 *
 * Every inference format passes its result through this check, so a format that forgets a rule, or
 * one that an application wrote, cannot send an undeclared function or a secret to a renderer.
 *
 * @module
 */

import { parseJsonPointer } from '../domain/json-pointer.ts';
import type { AgentToRendererMessage, CallRendererFunctionMessage } from '../domain/messages.ts';
import { assertSafeDataModelValue, writeToDataModel } from '../domain/schema/data-model.ts';
import {
  isDeeperThan,
  isMessageTooDeep,
  isPrototypeKey,
  isRecord,
  MAX_DATA_DEPTH,
} from '../domain/schema/guards.ts';
import { safeName } from '../domain/schema/safe-text.ts';
import { assertNoUnredactedSecrets, isRedactedSecretHandle } from '../domain/security.ts';
import type {
  A2uiCatalogDefinition,
  A2uiComponentNode,
  A2uiComponentSchema,
} from '../domain/types.ts';
import {
  type CatalogLookup,
  checkCheckRules,
  checkDeclaredValue,
  checkDynamicContent,
  checkFunctionCall,
  createCatalogLookup,
  type ValueScope,
  type Violation,
  violation,
} from './catalog-values.ts';

/** Reason why {@link findCatalogViolation} rejects a message. */
export type A2uiCatalogViolation = Violation;

/** What the check needs to know beyond the messages. */
export interface CatalogCheckContext {
  /** Returns the catalog of a surface that an earlier response created. */
  readonly surfaceCatalogId?: (surfaceId: string) => string | undefined;
}

/** Keys that the protocol puts on a component. They start with `@`, so no property can collide. */
const ENVELOPE_KEYS = new Set([
  'id',
  'component',
  '@catalogId',
  '@metadata',
  '@accessibility',
  '@checks',
]);

function isFiniteData(value: unknown, seen = new WeakSet<object>()): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (value === null || typeof value !== 'object' || seen.has(value)) return true;
  seen.add(value);
  return Object.values(value).every((item) => isFiniteData(item, seen));
}

/**
 * Rejects a message that no part of the checks may walk. A caller of a wire schema runs it first.
 *
 * @internal
 */
export function checkMessageDepth(message: unknown): Violation | undefined {
  return isMessageTooDeep(message) ? tooDeep('The message') : undefined;
}

function tooDeep(place: string): Violation {
  return violation('A2UI_TOO_DEEP', place, `is nested deeper than ${MAX_DATA_DEPTH} levels`);
}

/**
 * Checks what holds for all data: limited nesting, no prototype key, no number without a JSON form,
 * and no secret.
 *
 * @param depth How many levels already stand around the value.
 * @internal
 */
export function checkSafeData(
  value: unknown,
  path: string,
  allowsSecrets = false,
  depth = 0,
): Violation | undefined {
  if (isDeeperThan(value, MAX_DATA_DEPTH, depth)) return tooDeep(path);
  try {
    assertSafeDataModelValue(value);
  } catch {
    return violation('A2UI_FORBIDDEN_KEY', path, 'contains a prototype key');
  }
  if (!isFiniteData(value)) {
    return violation('A2UI_INVALID_VALUE', path, 'contains a number that is not finite');
  }
  if (allowsSecrets) return undefined;
  try {
    assertNoUnredactedSecrets(value);
  } catch {
    return violation('A2UI_SECRET', path, 'contains a value that looks like a secret');
  }
  return undefined;
}

function resolveComponent(
  node: A2uiComponentNode,
  surfaceCatalogId: string | undefined,
  lookup: CatalogLookup,
  path: string,
): A2uiComponentSchema | Violation {
  const catalogId = node['@catalogId'] ?? surfaceCatalogId;
  if (catalogId === undefined) {
    return violation(
      'A2UI_UNKNOWN_CATALOG',
      path,
      'names no catalog, and neither does its surface',
    );
  }
  const catalog = lookup.catalogs.get(catalogId);
  if (!catalog) {
    return violation('A2UI_UNKNOWN_CATALOG', path, 'names a catalog that is not active');
  }
  return catalog.components && Object.hasOwn(catalog.components, node.component)
    ? catalog.components[node.component]!
    : violation('A2UI_UNKNOWN_COMPONENT', path, 'is not a component of its catalog');
}

/** Names a component in an error. */
function placeOf({ component, id }: A2uiComponentNode): string {
  return `${safeName(component)} "${safeName(id)}"`;
}

/**
 * Checks one component against the catalog that it names, or the one of its surface.
 *
 * @internal
 */
export function checkComponent(
  node: A2uiComponentNode,
  surfaceCatalogId: string | undefined,
  lookup: CatalogLookup,
): Violation | undefined {
  const path = placeOf(node);
  const schema = resolveComponent(node, surfaceCatalogId, lookup, path);
  if ('code' in schema) return schema;
  const scope: ValueScope = {
    lookup,
    ...(surfaceCatalogId !== undefined ? { catalogId: surfaceCatalogId } : {}),
  };
  const properties = schema.properties ?? {};
  const isClosed = Object.keys(properties).length > 0;

  for (const [name, value] of Object.entries(node)) {
    if (value === undefined || ENVELOPE_KEYS.has(name)) continue;
    const at = `${path}, property "${safeName(name)}",`;
    if (!Object.hasOwn(properties, name)) {
      if (isClosed) return violation('A2UI_UNKNOWN_PROPERTY', at, 'is not declared');
      const found = checkDynamicContent(value, scope, at);
      if (found) return found;
      continue;
    }
    const found = checkDeclaredValue(value, properties[name]!, scope, at);
    if (found) return found;
  }

  for (const name of schema.requiredProps ?? []) {
    if (!Object.hasOwn(node, name) || node[name] === undefined) {
      return violation('A2UI_MISSING_PROPERTY', `${path}, property "${name}",`, 'is required');
    }
  }
  const { '@checks': checks, '@accessibility': accessibility } = node;
  if (checks !== undefined) {
    const at = `${path}, property "@checks",`;
    const isCheckable = schema.checkable === true || properties.checks?.kind === 'checks';
    if (!isCheckable) return violation('A2UI_UNKNOWN_PROPERTY', at, 'is not declared');
    const found = checkCheckRules(checks, scope, at);
    if (found) return found;
  }
  return accessibility === undefined
    ? undefined
    : checkDynamicContent(accessibility, scope, `${path}, property "@accessibility",`);
}

/**
 * Checks components that share a surface.
 *
 * An update does not name the catalog of its surface. When the caller does not know it either, the
 * components must be valid for at least one active catalog.
 */
function checkComponents(
  nodes: readonly A2uiComponentNode[],
  surfaceCatalogIds: readonly (string | undefined)[],
  lookup: CatalogLookup,
): Violation | undefined {
  const unsafe = first(
    nodes,
    (node) =>
      isPrototypeKey(node.id)
        ? violation('A2UI_FORBIDDEN_KEY', placeOf(node), 'has a prototype key as its ID')
        : checkSafeData(node, placeOf(node)),
  );
  if (unsafe) return unsafe;
  if (nodes.length > 0 && surfaceCatalogIds.length === 0) {
    return violation('A2UI_UNKNOWN_CATALOG', placeOf(nodes[0]!), 'has no active catalog');
  }
  const violations: Violation[] = [];
  for (const catalogId of surfaceCatalogIds) {
    const found = first(nodes, (node) => checkComponent(node, catalogId, lookup));
    if (!found) return undefined;
    violations.push(found);
  }
  // A catalog that knows the component says more about the mistake than one that does not.
  return violations.find(({ code }) => code !== 'A2UI_UNKNOWN_COMPONENT') ?? violations[0];
}

/**
 * Checks a call that the agent makes, with the calls in its arguments.
 *
 * @internal
 */
export function checkRendererCall(
  call: CallRendererFunctionMessage['callRendererFunction'],
  lookup: CatalogLookup,
  allowsSecrets = false,
): Violation | undefined {
  const { callFunction } = call;
  const path = `Renderer call "${safeName(callFunction['@call'])}"`;
  const unsafe = checkSafeData(callFunction.args ?? {}, path, allowsSecrets);
  if (unsafe) return unsafe;
  return checkFunctionCall(
    callFunction,
    { lookup, catalogId: callFunction.catalogId, caller: 'agent' },
    path,
  );
}

/** What an update of a data model meets. */
export interface DataUpdateContext {
  /** The data model before the update, when the caller knows it. */
  readonly dataModel?: Readonly<Record<string, unknown>>;
  /** Whether secrets are allowed. */
  readonly allowsSecrets?: boolean;
}

/** Tells whether a path leads into a redacted secret, which only a whole handle may replace. */
function entersSecretHandle(dataModel: unknown, segments: readonly string[]): boolean {
  let node = dataModel;
  for (const segment of segments) {
    if (isRedactedSecretHandle(node)) return true;
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, segment)) return false;
    node = (node as Record<string, unknown>)[segment];
  }
  return false;
}

/**
 * Checks an update of a data model. The cost grows with the update and not with the model.
 *
 * @internal
 */
export function checkDataUpdate(
  path: string | undefined,
  value: unknown,
  { dataModel, allowsSecrets = false }: DataUpdateContext = {},
): Violation | undefined {
  const at = 'Data update';
  let segments: readonly string[];
  try {
    segments = path === undefined || path === '/' ? [] : parseJsonPointer(path).segments;
  } catch {
    return violation('A2UI_FORBIDDEN_KEY', at, 'has a path that is not allowed');
  }
  if (!allowsSecrets && entersSecretHandle(dataModel, segments)) {
    return violation('A2UI_SECRET', at, 'changes a part of a redacted secret');
  }
  // The path belongs to the check: `/user/password/0` marks its value as a secret.
  const nested = segments.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
  return checkSafeData(nested, at, allowsSecrets);
}

const ID_KEYS = [['surfaceId', 'surface'], ['functionCallId', 'call']] as const;

/**
 * Rejects an ID that a plain object cannot hold as a key, and one that holds a secret.
 *
 * @param payload What a message holds next to its version.
 * @internal
 */
export function checkIds(payload: unknown, allowsSecrets = false): Violation | undefined {
  if (!isRecord(payload)) return undefined;
  return first(ID_KEYS, ([key, owner]) => {
    const id = payload[key];
    if (typeof id !== 'string') return undefined;
    const place = `The ID of the ${owner}`;
    return isPrototypeKey(id)
      ? violation('A2UI_FORBIDDEN_KEY', place, 'is a prototype key')
      : checkSafeData(id, place, allowsSecrets);
  });
}

/** The data model of a surface, as far as some messages tell. */
interface KnownModel {
  readonly dataModel: Readonly<Record<string, unknown>>;
  /** Whether the surface may hold more, because the messages did not create it. */
  readonly isPartial: boolean;
}

/** Follows the data models through some messages. */
class KnownData {
  readonly #models = new Map<string, KnownModel>();
  readonly #owned = new WeakSet<object>();

  create(surfaceId: string, dataModel: KnownModel['dataModel'] = {}): void {
    this.#models.set(surfaceId, { dataModel, isPartial: false });
  }

  delete(surfaceId: string): void {
    this.#models.delete(surfaceId);
  }

  /** Checks an update against what the messages before it wrote, and remembers it. */
  update(surfaceId: string, path: string | undefined, value: unknown): Violation | undefined {
    const { dataModel, isPartial } = this.#models.get(surfaceId) ??
      { dataModel: {}, isPartial: true };
    const found = checkDataUpdate(path, value, { dataModel });
    if (found) return found;
    try {
      this.#models.set(surfaceId, {
        dataModel: writeToDataModel(dataModel, path, value, { owned: this.#owned, isPartial }),
        isPartial: isPartial && path !== undefined && path !== '/',
      });
      return undefined;
    } catch {
      return violation('A2UI_INVALID_UPDATE', 'Data update', 'does not fit the data before it');
    }
  }
}

/**
 * Returns the first use of something that the catalogs do not declare or allow.
 *
 * @internal
 */
export function findCatalogViolation(
  messages: readonly AgentToRendererMessage[],
  catalogs: readonly A2uiCatalogDefinition[],
  context: CatalogCheckContext = {},
): A2uiCatalogViolation | undefined {
  const lookup = createCatalogLookup(catalogs);
  const created = new Map<string, string | undefined>();
  const data = new KnownData();
  const catalogsOf = (surfaceId: string): readonly (string | undefined)[] => {
    if (created.has(surfaceId)) return [created.get(surfaceId)];
    const known = context.surfaceCatalogId?.(surfaceId);
    return known === undefined ? [...lookup.catalogs.keys()] : [known];
  };

  for (const message of messages) {
    let found: Violation | undefined = checkMessageDepth(message) ??
      first(Object.values(message), (payload) => checkIds(payload));
    if (found) return found;
    if ('createSurface' in message) {
      const { surfaceId, catalogId, components, dataModel, metadata } = message.createSurface;
      if (catalogId !== undefined && !lookup.catalogs.has(catalogId)) {
        return violation('A2UI_UNKNOWN_CATALOG', 'Surface', 'names a catalog that is not active');
      }
      created.set(surfaceId, catalogId);
      found = checkSafeData(dataModel ?? {}, 'Data model') ??
        checkSafeData(metadata ?? {}, 'Surface metadata') ??
        checkComponents(components ?? [], [catalogId], lookup);
      data.create(surfaceId, dataModel);
    } else if ('updateComponents' in message) {
      const { surfaceId, components } = message.updateComponents;
      found = checkComponents(components, catalogsOf(surfaceId), lookup);
    } else if ('updateDataModel' in message) {
      const { surfaceId, path, value } = message.updateDataModel;
      found = data.update(surfaceId, path, value);
    } else if ('deleteSurface' in message) {
      data.delete(message.deleteSurface.surfaceId);
    } else if ('callRendererFunction' in message) {
      found = checkRendererCall(message.callRendererFunction, lookup);
    } else if ('agentFunctionResponse' in message) {
      found = checkSafeData(message.agentFunctionResponse, 'Function response');
    }
    if (found) return found;
  }
  return undefined;
}

function first<T>(
  items: readonly T[],
  check: (item: T) => Violation | undefined,
): Violation | undefined {
  for (const item of items) {
    const found = check(item);
    if (found) return found;
  }
  return undefined;
}
