/**
 * Outbound payload scanner for A2UI macro data isolation.
 *
 * Inspects component trees and inherently outbound payloads (`callRendererFunction`, `event`,
 * `functionCall`, `openUrl`, `formatString` `${...}` interpolations, and undeclared or
 * foreign-catalog `@call` invocations) across every key at every depth. Component-root structural
 * keys (`id`, `component`, `@catalogId`) are skipped ONLY at the component root.
 *
 * @module
 */

import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';
import { A2uiMacroStructuralError } from './types.ts';
import {
  collectDeclaredLocalFunctions,
  type ComponentOutboundInspection,
  DEFAULT_LOCAL_SAFE_FUNCTIONS,
  isLocalFunctionCall,
  type LocalFunctionCatalogIndex,
  normalizeLocalFnIndex,
  type OutboundScanContext,
  scanFormatStringTemplate,
} from './format-string-scan.ts';

export {
  collectDeclaredLocalFunctions,
  type ComponentOutboundInspection,
  DEFAULT_LOCAL_SAFE_FUNCTIONS,
  type LocalFunctionCatalogIndex,
};

const OUTBOUND_URL_PROP_RE =
  /^(?:url|uri|href|src|srcset|poster|formAction|link)$|(?:url|uri|href|src|srcset|link)$/i;
const CATALOG_URL_FORMATS = new Set([
  'uri',
  'url',
  'uri-reference',
  'iri',
  'iri-reference',
  'uri-template',
]);

/** Collect extra URL/URI property names declared via `format` or `kind`; fails closed past depth 8. */
export function collectCatalogUrlPropNames(
  catalogs: readonly A2uiCatalogDefinition[] | undefined,
): ReadonlySet<string> {
  const out = new Set<string>();
  if (!catalogs) return out;

  const scanSchemaNode = (
    propName: string,
    schema: Record<string, unknown>,
    depth: number,
  ): void => {
    if (depth > 8) {
      throw new A2uiMacroStructuralError(
        `Catalog component property schema exceeds maximum nesting depth (8) at "${propName}".`,
        'A2UI_MACRO_SCHEMA_DEPTH_EXCEEDED',
      );
    }
    if (
      (typeof schema.format === 'string' && CATALOG_URL_FORMATS.has(schema.format)) ||
      schema.kind === 'url' || schema.kind === 'uri'
    ) {
      out.add(propName);
    }
    if (isPlainRecord(schema.itemProperties)) scanProps(schema.itemProperties, depth + 1);
    if (isPlainRecord(schema.properties)) scanProps(schema.properties, depth + 1);
    if (isPlainRecord(schema.items)) scanSchemaNode(propName, schema.items, depth + 1);
    if (isPlainRecord(schema.additionalProperties)) {
      scanSchemaNode(propName, schema.additionalProperties, depth + 1);
    }
  };

  const scanProps = (props: Record<string, unknown>, depth: number): void => {
    for (const [propName, schema] of Object.entries(props)) {
      if (!isPlainRecord(schema)) continue;
      scanSchemaNode(propName, schema, depth);
    }
  };

  for (const cat of catalogs) {
    if (!cat.components) continue;
    for (const comp of Object.values(cat.components)) {
      if (comp.properties) scanProps(comp.properties as Record<string, unknown>, 0);
    }
  }
  return out;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scanValue(
  rootValue: unknown,
  localFns: LocalFunctionCatalogIndex,
  startOutbound: boolean,
  skipRootEnvelopeKeys: boolean,
  extraUrlProps?: ReadonlySet<string>,
): ComponentOutboundInspection {
  const ctx: OutboundScanContext = { rawRefs: [], opaqueReasons: [], localFns };

  const visit = (value: unknown, inOutbound: boolean, isComponentRoot: boolean): void => {
    if (typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, inOutbound, false);
      return;
    }
    const rec = value as Record<string, unknown>;

    if (Object.hasOwn(rec, '@path') && typeof rec['@path'] === 'string' && inOutbound) {
      ctx.rawRefs.push(rec['@path']);
    }

    if (Object.hasOwn(rec, '@call') && typeof rec['@call'] === 'string') {
      const fnName = rec['@call'];
      const explicitCatalogId = typeof rec.catalogId === 'string'
        ? rec.catalogId
        : typeof rec['@catalogId'] === 'string'
        ? rec['@catalogId']
        : undefined;
      const callOutbound = inOutbound ||
        !isLocalFunctionCall(localFns, fnName, explicitCatalogId);
      if (fnName === 'formatString' && isPlainRecord(rec.args)) {
        for (const [k, v] of Object.entries(rec.args)) {
          if (k === 'value') {
            if (typeof v === 'string') scanFormatStringTemplate(v, ctx, callOutbound, 0);
            else if (v !== undefined) {
              if (callOutbound) {
                ctx.opaqueReasons.push('dynamic formatString template in outbound payload');
              }
              visit(v, callOutbound, false);
            }
          } else {
            visit(v, callOutbound, false);
          }
        }
      } else if (rec.args !== undefined) {
        visit(rec.args, callOutbound, false);
      }
      for (const [k, v] of Object.entries(rec)) {
        if (k === '@call' || k === 'args') continue;
        if ((k === 'catalogId' || k === '@catalogId') && typeof v === 'string') continue;
        visit(v, callOutbound, false);
      }
      return;
    }

    const handledEvent = Object.hasOwn(rec, 'event') && isPlainRecord(rec.event);
    if (handledEvent) visit(rec.event, true, false);

    const handledFnCall = Object.hasOwn(rec, 'functionCall') && isPlainRecord(rec.functionCall);
    if (handledFnCall) visit(rec.functionCall, true, false);

    for (const [k, v] of Object.entries(rec)) {
      if (isComponentRoot && (k === 'id' || k === 'component' || k === '@catalogId')) continue;
      if ((handledEvent && k === 'event') || (handledFnCall && k === 'functionCall')) continue;
      const propOutbound = inOutbound || OUTBOUND_URL_PROP_RE.test(k) ||
        (extraUrlProps?.has(k) ?? false);
      visit(v, propOutbound, false);
    }
  };

  visit(rootValue, startOutbound, skipRootEnvelopeKeys);
  return { rawRefs: ctx.rawRefs, opaqueLeakReasons: ctx.opaqueReasons };
}

/**
 * Inspect an A2UI component node for all pointer references reachable from outbound surfaces:
 * `event`, `functionCall`, `openUrl`, `formatString` `${...}` interpolations, and undeclared or
 * foreign-catalog `@call` invocations.
 */
export function inspectComponentOutboundBindings(
  comp: A2uiComponentNode,
  localFns: LocalFunctionCatalogIndex | ReadonlySet<string> = DEFAULT_LOCAL_SAFE_FUNCTIONS,
  extraUrlProps?: ReadonlySet<string>,
): ComponentOutboundInspection {
  return scanValue(comp, normalizeLocalFnIndex(localFns), false, true, extraUrlProps);
}

/**
 * Inspect an inherently outbound value (such as `callRendererFunction.callFunction`) where every
 * `@path` and `formatString` interpolation directly returns data to the agent.
 */
export function inspectOutboundValue(
  value: unknown,
  localFns: LocalFunctionCatalogIndex | ReadonlySet<string> = DEFAULT_LOCAL_SAFE_FUNCTIONS,
): ComponentOutboundInspection {
  return scanValue(value, normalizeLocalFnIndex(localFns), true, false);
}
