/**
 * A2UI Express v1.0 decompiler and deterministic prompt snippet generator.
 *
 * Translates A2UI `"1.0"` `AgentToRendererMessage[]` into round-trippable Express syntax
 * (preserving falsy values `0`, `false`, `""`, `[]`, escaping strings/event names/map keys,
 * and honoring `updateDataModel.path`) and generates deterministic system prompt snippets for
 * both Express and Direct JSON inference formats.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import {
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiComponentSchema,
  isValidUax31Identifier,
} from '../../domain/types.ts';
import { ExpressCatalogError, ExpressValidationError } from '../domain/errors.ts';

const RESERVED_KEYS = new Set(['true', 'false', 'null', '_']);
const EXPRESS_PATH_RE = /^\/?[A-Za-z0-9_/]*$/;
const EXPRESS_SINGLE_SEGMENT_RE = /^[A-Za-z0-9_]+$/;

function quoteString(value: string): string {
  return JSON.stringify(value);
}

function formatMapKey(key: string): string {
  if (isValidUax31Identifier(key) && !RESERVED_KEYS.has(key)) return key;
  return quoteString(key);
}

function formatArgName(key: string, context: string): string {
  if (!isValidUax31Identifier(key) || RESERVED_KEYS.has(key)) {
    throw new ExpressValidationError(
      `Argument name "${key}" in ${context} cannot be represented as an Express identifier.`,
      { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
    );
  }
  return key;
}

function formatPath(path: string): string {
  if (path === '') return '$';
  if (path === '/') return '$/';
  if (!EXPRESS_PATH_RE.test(path)) {
    throw new ExpressValidationError(
      `Data path "${path}" contains characters not representable in Express PATH tokens.`,
      { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
    );
  }
  return `$${path}`;
}

function formatWritePath(path: string): string {
  if (path === '' || path === '/') return '$/';
  const abs = path.startsWith('/') ? path : `/${path}`;
  return formatPath(abs);
}

function deepValueEquals(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepValueEquals(item, b[i]));
  }
  const ka = Object.keys(a as Record<string, unknown>);
  const kb = Object.keys(b as Record<string, unknown>);
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    Object.hasOwn(b as Record<string, unknown>, k) &&
    deepValueEquals((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  );
}

function formatValue(value: unknown, componentIds: ReadonlySet<string>): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'string') return quoteString(value);
  if (Array.isArray(value)) {
    return `[${value.map((el) => formatValue(el, componentIds)).join(', ')}]`;
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (Object.hasOwn(rec, '@path') && typeof rec['@path'] === 'string') {
      return formatPath(rec['@path']);
    }
    if (Object.hasOwn(rec, '@call') && typeof rec['@call'] === 'string') {
      return formatFunctionCall(rec, componentIds);
    }
    if (
      Object.hasOwn(rec, 'event') && typeof rec.event === 'object' && rec.event !== null &&
      !Array.isArray(rec.event)
    ) {
      const ev = rec.event as Record<string, unknown>;
      if (typeof ev.name !== 'string') {
        throw new ExpressValidationError('Event action is missing a string "name".');
      }
      if (ev.context !== undefined && ev.context !== null) {
        if (typeof ev.context !== 'object' || Array.isArray(ev.context)) {
          throw new ExpressValidationError(`Event "${ev.name}" has non-object "context".`);
        }
        return `Event(${quoteString(ev.name)}, ${formatValue(ev.context, componentIds)})`;
      }
      return `Event(${quoteString(ev.name)})`;
    }
    if (
      Object.hasOwn(rec, 'componentId') && Object.hasOwn(rec, 'path') &&
      typeof rec.componentId === 'string' && typeof rec.path === 'string' &&
      Object.keys(rec).length === 2
    ) {
      const compRef = componentIds.has(rec.componentId)
        ? rec.componentId
        : quoteString(rec.componentId);
      return `Template(${compRef}, ${formatPath(rec.path)})`;
    }
    const entries = Object.entries(rec).map(([k, v]) =>
      `${formatMapKey(k)}: ${formatValue(v, componentIds)}`
    );
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
  }
  throw new ExpressValidationError(
    `Unsupported value type "${typeof value}" in Express decompiler.`,
  );
}

function formatFunctionCall(
  call: {
    readonly '@call'?: unknown;
    readonly args?: unknown;
    readonly catalogId?: unknown;
    readonly '@catalogId'?: unknown;
  },
  componentIds: ReadonlySet<string>,
): string {
  const fnName = typeof call['@call'] === 'string' ? call['@call'] : '';
  if (call.args !== undefined && call.args !== null) {
    if (typeof call.args !== 'object' || Array.isArray(call.args)) {
      throw new ExpressValidationError(`Function call "${fnName}" has non-object "args".`);
    }
  }
  const argEntries: string[] = [];
  if (typeof call.args === 'object' && call.args !== null) {
    for (const [k, v] of Object.entries(call.args as Record<string, unknown>)) {
      argEntries.push(
        `${formatArgName(k, `function "${fnName}"`)}=${formatValue(v, componentIds)}`,
      );
    }
  }
  const explicitCatalogId = typeof call.catalogId === 'string'
    ? call.catalogId
    : typeof call['@catalogId'] === 'string'
    ? call['@catalogId']
    : undefined;
  if (explicitCatalogId !== undefined) {
    argEntries.push(`catalogId=${quoteString(explicitCatalogId)}`);
  }
  return `${fnName}(${argEntries.join(', ')})`;
}

function formatCheck(
  check: unknown,
  componentIds: ReadonlySet<string>,
  parentValue: unknown,
): string {
  if (typeof check !== 'object' || check === null || Array.isArray(check)) {
    throw new ExpressValidationError('Invalid check rule entry.');
  }
  const rec = check as Record<string, unknown>;
  const cond = rec.condition as Record<string, unknown> | undefined;
  if (!cond || typeof cond['@call'] !== 'string') {
    throw new ExpressValidationError('Check rule missing condition.@call.');
  }
  const args: string[] = [];
  if (cond.args !== undefined && cond.args !== null) {
    if (typeof cond.args !== 'object' || Array.isArray(cond.args)) {
      throw new ExpressValidationError(`Check "${cond['@call']}" has non-object args.`);
    }
    for (const [k, v] of Object.entries(cond.args as Record<string, unknown>)) {
      if (k === 'value' && parentValue !== undefined && deepValueEquals(v, parentValue)) continue;
      args.push(`${formatArgName(k, `check "?${cond['@call']}"`)}=${formatValue(v, componentIds)}`);
    }
  }
  if (typeof rec.message === 'string' && rec.message.length > 0) {
    args.push(`message=${quoteString(rec.message)}`);
  }
  return args.length > 0 ? `?${cond['@call']}(${args.join(', ')})` : `?${cond['@call']}`;
}

function formatComponentValue(
  propName: string,
  val: unknown,
  propSchema: Readonly<Record<string, unknown>> | undefined,
  componentIds: ReadonlySet<string>,
  parentValue: unknown,
): string {
  if (propName === 'checks' && Array.isArray(val)) {
    return `[${val.map((c) => formatCheck(c, componentIds, parentValue)).join(', ')}]`;
  }
  if (propSchema?.kind === 'child' && typeof val === 'string' && componentIds.has(val)) {
    return val;
  }
  if (propSchema?.kind === 'childList' && Array.isArray(val)) {
    return `[${
      val.map((id) =>
        typeof id === 'string' && componentIds.has(id) ? id : formatValue(id, componentIds)
      ).join(', ')
    }]`;
  }
  if (propSchema?.kind === 'tabs' && Array.isArray(val)) {
    return `[${
      val.map((tab) => {
        if (typeof tab !== 'object' || tab === null || Array.isArray(tab)) {
          return formatValue(tab, componentIds);
        }
        const entries = Object.entries(tab as Record<string, unknown>).map(([k, v]) => {
          const rendered = k === 'child' && typeof v === 'string' && componentIds.has(v)
            ? v
            : formatValue(v, componentIds);
          return `${formatMapKey(k)}: ${rendered}`;
        });
        return `{ ${entries.join(', ')} }`;
      }).join(', ')
    }]`;
  }
  return formatValue(val, componentIds);
}

function emitInitialDataModelLines(
  dataModel: Readonly<Record<string, unknown>>,
  out: string[],
): void {
  const entries = Object.entries(dataModel);
  if (entries.length === 0) {
    out.push('$/ = {}');
    return;
  }
  const allSimpleKeys = entries.every(([k]) => EXPRESS_SINGLE_SEGMENT_RE.test(k));
  if (!allSimpleKeys) {
    out.push(`$/ = ${formatValue(dataModel, new Set())}`);
    return;
  }
  for (const [k, v] of entries) {
    out.push(`$/${k} = ${formatValue(v, new Set())}`);
  }
}

function findComponentSchema(
  catalogs: ReadonlyMap<string, A2uiCatalogDefinition>,
  catalogId: string,
  componentName: string,
): A2uiComponentSchema {
  const cat = catalogs.get(catalogId);
  if (!cat) {
    throw new ExpressCatalogError(`Catalog "${catalogId}" is not provided to decompileToExpress.`);
  }
  if (!cat.components || !Object.hasOwn(cat.components, componentName)) {
    throw new ExpressValidationError(
      `Component "${componentName}" is not declared in catalog "${catalogId}".`,
      { code: 'A2UI_EXPRESS_UNKNOWN_COMPONENT' },
    );
  }
  return cat.components[componentName]!;
}

function decompileComponent(
  node: A2uiComponentNode,
  surfaceCatalogId: string,
  catalogs: ReadonlyMap<string, A2uiCatalogDefinition>,
  componentIds: ReadonlySet<string>,
): string {
  if (!isValidUax31Identifier(node.id)) {
    throw new ExpressValidationError(`Component id "${node.id}" is not a valid UAX 31 identifier.`);
  }
  const owningCatalogId = node['@catalogId'] ?? surfaceCatalogId;
  const schema = findComponentSchema(catalogs, owningCatalogId, node.component);
  const propSchemas = schema.properties ?? {};
  const args: string[] = [];

  for (const [k, v] of Object.entries(node)) {
    if (k === 'id' || k === 'component' || v === undefined) continue;
    if (k === '@catalogId') {
      if (v !== surfaceCatalogId) args.push(`catalogId=${quoteString(String(v))}`);
      continue;
    }
    const pSchema = Object.hasOwn(propSchemas, k) ? propSchemas[k] : undefined;
    const argKey = formatArgName(k, `component "${node.component}"`);
    args.push(`${argKey}=${formatComponentValue(k, v, pSchema, componentIds, node.value)}`);
  }

  return `${node.id} = ${node.component}(${args.join(', ')})`;
}

/**
 * Decompile A2UI v1.0 {@link AgentToRendererMessage}s back into round-trippable Express syntax.
 *
 * Throws {@link ExpressCatalogError} or {@link ExpressValidationError} on unknown catalogs,
 * unknown components, or malformed event/call structures rather than silently dropping nodes.
 */
export function decompileToExpress(
  messages: readonly AgentToRendererMessage[],
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
): string {
  const catalogMap = new Map<string, A2uiCatalogDefinition>();
  for (const c of catalogs) catalogMap.set(c.catalogId, c);
  const defaultCatalogId = catalogs[0]?.catalogId;
  if (!defaultCatalogId) {
    throw new ExpressCatalogError('At least one catalog is required for decompileToExpress.');
  }

  const lines: string[] = [];
  const surfaceCatalogs = new Map<string, string>();
  const emittedComponentIds = new Set<string>();
  const deletedSurfaces = new Set<string>();
  let activeSurfaceId: string | undefined;
  let sawCreateSurface = false;

  const allBlockComponentIds = new Set<string>();
  for (const msg of messages) {
    if ('createSurface' in msg) {
      for (const comp of msg.createSurface.components ?? []) allBlockComponentIds.add(comp.id);
    } else if ('updateComponents' in msg) {
      for (const comp of msg.updateComponents.components) allBlockComponentIds.add(comp.id);
    }
  }

  const assertSingleSurface = (surfaceId: string): void => {
    if (deletedSurfaces.has(surfaceId)) {
      throw new ExpressValidationError(
        `Cannot decompile operation on surface "${surfaceId}" after deleteSurface("${surfaceId}") in the same Express block.`,
        { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
      );
    }
    if (activeSurfaceId !== undefined && activeSurfaceId !== surfaceId) {
      throw new ExpressValidationError(
        `Cannot decompile multi-surface batch ("${activeSurfaceId}" and "${surfaceId}") into a single Express block.`,
        { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
      );
    }
  };

  const ensureSurfaceHeader = (
    surfaceId: string,
    catalogId: string,
    sendDataModel?: boolean,
    forceExplicitCatalog = false,
  ): void => {
    assertSingleSurface(surfaceId);
    if (activeSurfaceId !== undefined) return;
    activeSurfaceId = surfaceId;
    const headerArgs = [quoteString(surfaceId)];
    if (catalogId !== defaultCatalogId || forceExplicitCatalog) {
      headerArgs.push(`catalogId=${quoteString(catalogId)}`);
    }
    if (sendDataModel !== undefined) headerArgs.push(`sendDataModel=${String(sendDataModel)}`);
    lines.push(`surface(${headerArgs.join(', ')})`);
  };

  const emitComponents = (
    comps: readonly A2uiComponentNode[],
    surfaceCatalogId: string,
  ): void => {
    for (const comp of comps) {
      if (emittedComponentIds.has(comp.id)) {
        throw new ExpressValidationError(
          `Component identifier "${comp.id}" is declared multiple times and cannot be represented in a single Express block.`,
          { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
        );
      }
      emittedComponentIds.add(comp.id);
      lines.push(decompileComponent(comp, surfaceCatalogId, catalogMap, allBlockComponentIds));
    }
  };

  for (const msg of messages) {
    if ('createSurface' in msg) {
      const cs = msg.createSurface;
      if (sawCreateSurface || activeSurfaceId !== undefined) {
        throw new ExpressValidationError(
          `Cannot decompile createSurface("${cs.surfaceId}") after an earlier surface message in the same Express block.`,
          { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
        );
      }
      const surfaceCatalogId = cs.catalogId ?? defaultCatalogId;
      if (!catalogMap.has(surfaceCatalogId)) {
        throw new ExpressCatalogError(`Unknown catalogId "${surfaceCatalogId}" in createSurface.`);
      }
      sawCreateSurface = true;
      surfaceCatalogs.set(cs.surfaceId, surfaceCatalogId);
      const comps = cs.components ?? [];
      const hasRoot = comps.some((c) => c.id === 'root');
      ensureSurfaceHeader(
        cs.surfaceId,
        surfaceCatalogId,
        cs.sendDataModel,
        !hasRoot && cs.sendDataModel === undefined,
      );
      emitComponents(comps, surfaceCatalogId);
      if (cs.dataModel !== undefined) {
        emitInitialDataModelLines(cs.dataModel, lines);
      }
    } else if ('updateComponents' in msg) {
      const uc = msg.updateComponents;
      if (!sawCreateSurface && uc.components.some((c) => c.id === 'root')) {
        throw new ExpressValidationError(
          'Cannot decompile standalone updateComponents containing "root" without createSurface (Express compiles "root" assignments as createSurface).',
          { code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE' },
        );
      }
      const catId = surfaceCatalogs.get(uc.surfaceId) ?? defaultCatalogId;
      ensureSurfaceHeader(uc.surfaceId, catId);
      emitComponents(uc.components, catId);
    } else if ('updateDataModel' in msg) {
      const ud = msg.updateDataModel;
      const catId = surfaceCatalogs.get(ud.surfaceId) ?? defaultCatalogId;
      ensureSurfaceHeader(ud.surfaceId, catId);
      const targetPath = ud.path ?? '/';
      if (ud.value === null || ud.value === undefined) {
        lines.push(`${formatWritePath(targetPath)} = null`);
      } else {
        lines.push(`${formatWritePath(targetPath)} = ${formatValue(ud.value, new Set())}`);
      }
    } else if ('deleteSurface' in msg) {
      deletedSurfaces.add(msg.deleteSurface.surfaceId);
      lines.push(`deleteSurface(${quoteString(msg.deleteSurface.surfaceId)})`);
    } else if ('callRendererFunction' in msg) {
      lines.push(formatFunctionCall(msg.callRendererFunction.callFunction, new Set()));
    }
  }

  return lines.join('\n');
}

export { type A2uiPromptSnippetOptions, generateA2uiPromptSnippet } from './prompt-snippet.ts';
