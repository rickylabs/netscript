/**
 * Compiles A2UI Express into A2UI v1.0 messages and checks them against the active catalogs.
 *
 * @module
 */

import { findCatalogViolation } from '../../application/catalog-check.ts';
import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { describeIssue } from '../../domain/schema/safe-text.ts';
import { A2UI_PROTOCOL_VERSION, type A2uiCatalogDefinition } from '../../domain/types.ts';
import { stripBlockTags } from '../../inference/domain/format.ts';
import { SizeBudget } from '../../inference/domain/size-budget.ts';
import { ExpressValidationError, ParseError } from '../domain/errors.ts';
import { parseExpressProgram } from '../domain/parser.ts';
import { lowerFunctionCall, takeNamedString } from './compiler-calls.ts';
import { buildExpressCatalogIndex, type ExpressCatalogIndex } from './compiler-catalog.ts';
import type { ExpressBudget } from './compiler-context.ts';
import { compileSurfaceUnit, openExpressScope, type OpenScope } from './compiler-emit.ts';
import { type CallUnit, splitExpressUnits, type SurfaceUnit } from '../domain/program-units.ts';

/** Options controlling {@link compileExpress}. */
export interface CompileExpressOptions {
  /** Fallback surface identifier when the Express source omits `surface("...")`. */
  readonly defaultSurfaceId?: string;
  /** Optional default catalog identifier when multiple catalogs are supplied. */
  readonly defaultCatalogId?: string;
  /** Deterministic function-call ID prefix for compiled standalone `callRendererFunction` calls. */
  readonly functionCallIdPrefix?: string;
}

/** Compiles `deleteSurface(id?)`. Without an ID, it deletes the surface of its scope. */
function compileDelete({ call }: CallUnit, { header, scope }: OpenScope): AgentToRendererMessage {
  const [arg, extra] = call.args;
  const isKnown = arg?.name === undefined || arg.name === 'surfaceId';
  const surfaceId = arg ? scope.evaluate(arg.value, null) : header.surfaceId;
  if (extra || !isKnown || typeof surfaceId !== 'string' || surfaceId.length === 0) {
    throw new ExpressValidationError('deleteSurface() takes the ID of one surface.', call.span);
  }
  return { version: A2UI_PROTOCOL_VERSION, deleteSurface: { surfaceId } };
}

/** Compiles a statement that calls a renderer function. The message always names the catalog. */
function compileRendererCall(
  { call }: CallUnit,
  { scope }: OpenScope,
  defaultCallId: string,
): AgentToRendererMessage {
  const owner = `function "${call.callee}"`;
  const { value, rest } = takeNamedString(call.args, 'functionCallId', owner, scope.context);
  const lowered = lowerFunctionCall({ ...call, args: rest }, scope.context);
  return {
    version: A2UI_PROTOCOL_VERSION,
    callRendererFunction: {
      functionCallId: value ?? defaultCallId,
      callFunction: { ...lowered.call, catalogId: lowered.catalogId },
    },
  };
}

function compileUnits(
  source: string,
  index: ExpressCatalogIndex,
  options: CompileExpressOptions,
  budget: ExpressBudget,
): readonly AgentToRendererMessage[] {
  const units = splitExpressUnits(parseExpressProgram(stripBlockTags(source)));
  const prefix = options.functionCallIdPrefix ?? 'fc';
  const scopes = new Map<SurfaceUnit, OpenScope>();
  const scopeOf = (unit: SurfaceUnit): OpenScope => {
    const open = scopes.get(unit) ??
      openExpressScope(unit, index, options.defaultSurfaceId ?? 'default', budget);
    scopes.set(unit, open);
    return open;
  };
  const usedAsDefault = new Set(
    units.flatMap((unit) => unit.kind === 'surface' ? [] : [unit.scope]),
  );
  let calls = 0;
  return units.flatMap((unit): readonly AgentToRendererMessage[] => {
    if (unit.kind === 'surface') {
      // `surface("a")` before `deleteSurface()` only names the surface to delete.
      const isOnlyName = unit.assignments.length === 0 && usedAsDefault.has(unit) &&
        unit.header!.args.length <= 1;
      return isOnlyName ? [] : compileSurfaceUnit(unit, scopeOf(unit), index);
    }
    const open = scopeOf(unit.scope);
    if (unit.kind === 'delete') return [compileDelete(unit, open)];
    calls++;
    return [compileRendererCall(unit, open, `${prefix}-${calls}`)];
  });
}

/**
 * Compile an A2UI Express v1.0 source document into validated {@link AgentToRendererMessage}s.
 *
 * @param source Express source text matching `Express.g4`. Its `<a2ui>` tags are optional.
 * @param catalogs Active A2UI v1.0 catalogs (defaults to `[BASIC_CATALOG_DEFINITION]`).
 * @param options Optional compiler settings.
 * @returns Validated A2UI v1.0 agent-to-renderer wire messages.
 */
export function compileExpress(
  source: string,
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: CompileExpressOptions = {},
): readonly AgentToRendererMessage[] {
  const index = buildExpressCatalogIndex(catalogs, options.defaultCatalogId);
  const budget: ExpressBudget = new SizeBudget(
    source.length,
    (message, span) =>
      new ExpressValidationError(message, { code: 'A2UI_EXPRESS_EXPANSION_EXCEEDED', ...span }),
  );
  const messages = compileUnits(source, index, options, budget);
  if (messages.length === 0) {
    throw new ParseError('The block has no components, no data and no calls.', {
      code: 'A2UI_EXPRESS_EMPTY_BLOCK',
    });
  }
  budget.assertFits(messages);
  for (const message of messages) {
    const parsed = parseAgentToRendererMessage(message);
    if (!parsed.ok) {
      throw new ExpressValidationError(
        `Compiled A2UI message failed v1.0 wire validation: ${describeIssue(parsed.issues)}`,
        { code: 'A2UI_EXPRESS_WIRE_VALIDATION_FAILED' },
      );
    }
  }
  const violation = findCatalogViolation(messages, catalogs);
  if (violation) throw new ExpressValidationError(violation.message, { code: violation.code });
  return messages;
}
