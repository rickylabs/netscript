/**
 * A2UI Express v1.0 compiler: lowers parsed `Express.g4` AST into validated
 * `AgentToRendererMessage[]` checked against active catalog schemas.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  isValidUax31Identifier,
} from '../../domain/types.ts';
import type {
  ExpressCallArgNode,
  ExpressCallNode,
  ExpressCheckNode,
  ExpressExpressionNode,
  ExpressSpan,
} from '../domain/ast.ts';
import { ExpressIdCollisionError, ExpressValidationError } from '../domain/errors.ts';
import { parseExpressProgram } from '../domain/parser.ts';
import {
  assembleCompiledMessages,
  type CompiledDataWrite,
  lowerSurfaceDirective,
} from './compiler-emit.ts';
import {
  assertPropertyBindingsAllowed,
  assertSafeExpressDataPath,
  assertSafeExpressKey,
  assertSafeExpressReadPath,
  buildExpressCatalogIndex,
  type ExpressInlineContext,
  lowerCheckRule,
  lowerEventCall,
  lowerFunctionCall,
  lowerTemplateCall,
  resolveCatalogComponent,
  resolveCatalogFunction,
} from './compiler-helpers.ts';

/** Options controlling {@link compileExpress}. */
export interface CompileExpressOptions {
  /** Fallback surface identifier when the Express source omits `surface("...")`. */
  readonly defaultSurfaceId?: string;
  /** Optional default catalog identifier when multiple catalogs are supplied. */
  readonly defaultCatalogId?: string;
  /** Deterministic function-call ID prefix for compiled standalone `callRendererFunction` calls. */
  readonly functionCallIdPrefix?: string;
}

const METADATA_PROPS = new Set(['@catalogId', '@metadata', 'accessibility', 'weight']);
const RESERVED_WIRE_PROPS = new Set(['id', 'component']);

function isUserCallNamed(call: ExpressCallNode, name: string): boolean {
  if (call.isSystem) return false;
  const target = call.callee;
  return target === name;
}

/**
 * Compile an A2UI Express v1.0 source document into validated {@link AgentToRendererMessage}s.
 *
 * @param source Express source text matching `Express.g4`.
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
  const program = parseExpressProgram(source);
  const prefix = options.functionCallIdPrefix ?? 'fc';

  let surfaceId = options.defaultSurfaceId ?? 'default';
  let activeCatalogId = index.defaultCatalogId;
  let explicitSurfaceCatalog = false;
  let sendDataModel: boolean | undefined;
  let sawSurfaceDirective = false;

  const declaredVarNames = new Set<string>();
  const componentVarIds = new Set<string>();
  const valueVarAsts = new Map<string, ExpressExpressionNode>();
  const valueVars = new Map<string, unknown>();
  const resolvingVars = new Set<string>();
  const usedIds = new Set<string>();
  const components: A2uiComponentNode[] = [];
  const dataWrites: CompiledDataWrite[] = [];
  const trailingMessages: AgentToRendererMessage[] = [];
  let fnCallSeq = 0;

  // Pass 1: discover declared variable names and distinguish component vs value variables
  // before lowering so forward value references resolve properly (never to their own name).
  for (const stmt of program.statements) {
    if (stmt.kind === 'assignment' && stmt.targetKind === 'identifier') {
      assertSafeExpressKey(stmt.target, 'variable assignment', stmt.span);
      if (declaredVarNames.has(stmt.target)) {
        throw new ExpressIdCollisionError(stmt.target, stmt.span);
      }
      declaredVarNames.add(stmt.target);
      const isCompCall = stmt.value.kind === 'call' && !stmt.value.isSystem &&
        resolveCatalogComponent(index, activeCatalogId, stmt.value.callee) !== undefined;
      if (isCompCall) {
        componentVarIds.add(stmt.target);
      } else {
        valueVarAsts.set(stmt.target, stmt.value);
      }
    }
  }

  const reserveId = (id: string, isInline: boolean, span: ExpressSpan): string => {
    if (!isValidUax31Identifier(id)) {
      throw new ExpressValidationError(`Component identifier "${id}" is not a valid UAX 31 name.`, {
        code: 'A2UI_EXPRESS_INVALID_ID',
        ...span,
      });
    }
    if (usedIds.has(id) || (isInline && declaredVarNames.has(id))) {
      throw new ExpressIdCollisionError(id, span);
    }
    usedIds.add(id);
    return id;
  };

  const compileComponent = (call: ExpressCallNode, id: string, isInline: boolean): string => {
    const reservedId = reserveId(id, isInline, call.span);
    let explicitCatalogId: string | undefined;
    const rawArgs: ExpressCallArgNode[] = [];
    for (const arg of call.args) {
      if (arg.name === 'catalogId') {
        const val = evalExpression(arg.value, null);
        if (typeof val !== 'string') {
          throw new ExpressValidationError('"catalogId" must be a string.', arg.span);
        }
        explicitCatalogId = val;
      } else {
        rawArgs.push(arg);
      }
    }

    const entry = resolveCatalogComponent(index, activeCatalogId, call.callee, explicitCatalogId);
    if (!entry) {
      throw new ExpressValidationError(`Unknown component "${call.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_COMPONENT',
        ...call.span,
      });
    }

    const propMap = entry.schema.properties ?? {};
    const propOrder = Object.keys(propMap);
    const isCheckable = entry.schema.checkable === true || Object.hasOwn(propMap, 'checks');
    const assignedProps = new Map<string, ExpressExpressionNode>();
    let posIdx = 0;

    for (const arg of rawArgs) {
      if (arg.name !== undefined) {
        assertSafeExpressKey(arg.name, `component "${call.callee}" property`, arg.span);
        if (RESERVED_WIRE_PROPS.has(arg.name)) {
          throw new ExpressValidationError(
            `Property "${arg.name}" is reserved by the A2UI component envelope.`,
            arg.span,
          );
        }
        if (
          arg.name !== 'checks' && propOrder.length > 0 && !Object.hasOwn(propMap, arg.name) &&
          !METADATA_PROPS.has(arg.name)
        ) {
          throw new ExpressValidationError(
            `Property "${arg.name}" is not a valid property of component "${call.callee}".`,
            arg.span,
          );
        }
        assignedProps.set(arg.name, arg.value);
      } else if (arg.value.kind === 'variable' && arg.value.isSkipped) {
        posIdx++;
      } else {
        const targetProp = propOrder[posIdx];
        if (!targetProp) {
          const looksLikeChecks = arg.value.kind === 'check' ||
            (arg.value.kind === 'array' && arg.value.elements.every((e) => e.kind === 'check'));
          if (looksLikeChecks) {
            assignedProps.set('checks', arg.value);
            continue;
          }
          throw new ExpressValidationError(
            `Too many positional arguments for component "${call.callee}".`,
            arg.span,
          );
        }
        posIdx++;
        assignedProps.set(targetProp, arg.value);
      }
    }

    const node: Record<string, unknown> = { id: reservedId, component: call.callee };
    if (entry.catalogId !== activeCatalogId) node['@catalogId'] = entry.catalogId;
    const deferredInlineChildren: Array<() => void> = [];
    let rawChecksExpr: ExpressExpressionNode | undefined;

    for (const [propName, expr] of assignedProps.entries()) {
      if (propName === 'checks') {
        rawChecksExpr = expr;
        continue;
      }
      if (expr.kind === 'check') {
        throw new ExpressValidationError(
          `Validation check "?${expr.name}" cannot be passed to property "${propName}" on "${call.callee}".`,
          expr.span,
        );
      }
      const propSchema = Object.hasOwn(propMap, propName) ? propMap[propName] : undefined;
      const evaluated = evalExpression(expr, {
        parentId: reservedId,
        propName,
        deferred: deferredInlineChildren,
      });
      assertPropertyBindingsAllowed(call.callee, propName, evaluated, propSchema, expr.span);
      node[propName] = evaluated;
    }

    if (rawChecksExpr !== undefined) {
      if (!isCheckable) {
        throw new ExpressValidationError(
          `Component "${call.callee}" does not support validation checks.`,
          { code: 'A2UI_EXPRESS_INVALID_CHECK_TARGET', ...rawChecksExpr.span },
        );
      }
      const checkNodes: ExpressCheckNode[] = rawChecksExpr.kind === 'check'
        ? [rawChecksExpr]
        : rawChecksExpr.kind === 'array'
        ? rawChecksExpr.elements.map((el) => {
          if (el.kind !== 'check') {
            throw new ExpressValidationError(
              `Expected ?check item in "${call.callee}.checks".`,
              el.span,
            );
          }
          return el;
        })
        : (() => {
          throw new ExpressValidationError(
            `Expected ?check or array of ?check rules for "${call.callee}.checks".`,
            rawChecksExpr.span,
          );
        })();
      node.checks = checkNodes.map((chk) =>
        lowerCheckRule(chk, node.value, index, activeCatalogId, evalExpression)
      );
    }

    for (const reqProp of entry.schema.requiredProps ?? []) {
      if (!Object.hasOwn(node, reqProp) || node[reqProp] === undefined) {
        throw new ExpressValidationError(
          `Component "${call.callee}" (${reservedId}) is missing required property "${reqProp}".`,
          { code: 'A2UI_EXPRESS_MISSING_REQUIRED_PROP', ...call.span },
        );
      }
    }

    components.push(node as A2uiComponentNode);
    for (const emitChild of deferredInlineChildren) emitChild();
    return reservedId;
  };

  const evalExpression = (
    expr: ExpressExpressionNode,
    inlineCtx: ExpressInlineContext | null,
  ): unknown => {
    switch (expr.kind) {
      case 'literal':
        return expr.value;
      case 'path':
        return { '@path': assertSafeExpressReadPath(expr.path, expr.span) };
      case 'variable':
        if (expr.isSkipped) {
          throw new ExpressValidationError(
            'Skipped sentinel "_" is only valid in call arguments.',
            {
              code: 'A2UI_EXPRESS_INVALID_SKIP',
              ...expr.span,
            },
          );
        }
        if (componentVarIds.has(expr.name)) return expr.name;
        if (valueVars.has(expr.name)) return structuredClone(valueVars.get(expr.name));
        if (valueVarAsts.has(expr.name)) {
          if (resolvingVars.has(expr.name)) {
            throw new ExpressValidationError(`Cyclic variable reference "${expr.name}".`, {
              code: 'A2UI_EXPRESS_CYCLIC_VAR',
              ...expr.span,
            });
          }
          resolvingVars.add(expr.name);
          const resolved = evalExpression(valueVarAsts.get(expr.name)!, null);
          resolvingVars.delete(expr.name);
          valueVars.set(expr.name, resolved);
          return structuredClone(resolved);
        }
        throw new ExpressValidationError(`Undefined variable "${expr.name}".`, {
          code: 'A2UI_EXPRESS_UNDEFINED_VAR',
          ...expr.span,
        });
      case 'array':
        return expr.elements.map((el, i) =>
          evalExpression(
            el,
            inlineCtx
              ? {
                parentId: inlineCtx.parentId,
                propName: `${inlineCtx.propName}_${i}`,
                deferred: inlineCtx.deferred,
              }
              : null,
          )
        );
      case 'map': {
        const obj: Record<string, unknown> = {};
        for (const entry of expr.entries) {
          assertSafeExpressKey(entry.key, 'map literal', entry.span);
          obj[entry.key] = evalExpression(
            entry.value,
            inlineCtx
              ? {
                parentId: inlineCtx.parentId,
                propName: `${inlineCtx.propName}_${entry.key}`,
                deferred: inlineCtx.deferred,
              }
              : null,
          );
        }
        return obj;
      }
      case 'check':
        throw new ExpressValidationError(
          `Validation check "?${expr.name}" is only valid on a checkable component.`,
          { code: 'A2UI_EXPRESS_INVALID_CHECK_TARGET', ...expr.span },
        );
      case 'call':
        if (isUserCallNamed(expr, 'Event')) return lowerEventCall(expr, evalExpression);
        if (isUserCallNamed(expr, 'Template')) {
          return lowerTemplateCall(expr, inlineCtx, evalExpression);
        }
        if (!expr.isSystem && resolveCatalogComponent(index, activeCatalogId, expr.callee)) {
          if (!inlineCtx) {
            throw new ExpressValidationError(
              `Inline component "${expr.callee}" cannot appear outside a component property.`,
              expr.span,
            );
          }
          const inlineId = `${inlineCtx.parentId}_${inlineCtx.propName}`;
          inlineCtx.deferred.push(() => {
            compileComponent(expr, inlineId, true);
          });
          return inlineId;
        }
        return lowerFunctionCall(expr, index, activeCatalogId, evalExpression).callObj;
    }
  };

  for (const stmt of program.statements) {
    if (stmt.kind === 'expression-statement') {
      const expr = stmt.expression;
      if (expr.kind === 'call' && isUserCallNamed(expr, 'surface')) {
        if (sawSurfaceDirective) {
          throw new ExpressValidationError(
            'Multiple surface() directives in one Express block are not permitted.',
            expr.span,
          );
        }
        sawSurfaceDirective = true;
        const parsed = lowerSurfaceDirective(expr, index, evalExpression);
        if (parsed.surfaceId !== undefined) surfaceId = parsed.surfaceId;
        if (parsed.catalogId !== undefined) {
          activeCatalogId = parsed.catalogId;
          explicitSurfaceCatalog = true;
        }
        if (parsed.sendDataModel !== undefined) sendDataModel = parsed.sendDataModel;
        continue;
      }
      if (expr.kind === 'call' && isUserCallNamed(expr, 'deleteSurface')) {
        const idArg = expr.args[0];
        const targetId = idArg ? evalExpression(idArg.value, null) : surfaceId;
        if (typeof targetId !== 'string' || targetId.length === 0) {
          throw new ExpressValidationError(
            'deleteSurface() requires a non-empty surfaceId.',
            expr.span,
          );
        }
        trailingMessages.push({
          version: A2UI_PROTOCOL_VERSION,
          deleteSurface: { surfaceId: targetId },
        });
        continue;
      }
      if (
        expr.kind === 'call' && !expr.isSystem &&
        resolveCatalogFunction(index, activeCatalogId, expr.callee)
      ) {
        const { callObj, catalogId } = lowerFunctionCall(
          expr,
          index,
          activeCatalogId,
          evalExpression,
        );
        fnCallSeq++;
        trailingMessages.push({
          version: A2UI_PROTOCOL_VERSION,
          callRendererFunction: {
            functionCallId: `${prefix}-${fnCallSeq}`,
            callFunction: { ...callObj, catalogId },
          },
        });
        continue;
      }
      throw new ExpressValidationError(
        'Top-level expression must be surface(), deleteSurface(), a catalog function call, or an assignment.',
        stmt.span,
      );
    }

    if (stmt.targetKind === 'path') {
      dataWrites.push({
        path: assertSafeExpressDataPath(stmt.target, stmt.span),
        value: evalExpression(stmt.value, null),
        span: stmt.span,
      });
    } else if (
      stmt.value.kind === 'call' && !stmt.value.isSystem &&
      resolveCatalogComponent(index, activeCatalogId, stmt.value.callee)
    ) {
      componentVarIds.add(stmt.target);
      valueVarAsts.delete(stmt.target);
      compileComponent(stmt.value, stmt.target, false);
    } else if (
      stmt.value.kind === 'call' && !stmt.value.isSystem &&
      !isUserCallNamed(stmt.value, 'Event') &&
      !isUserCallNamed(stmt.value, 'Template') &&
      !resolveCatalogFunction(index, activeCatalogId, stmt.value.callee)
    ) {
      throw new ExpressValidationError(`Unknown component or function "${stmt.value.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_COMPONENT',
        ...stmt.value.span,
      });
    } else if (!valueVars.has(stmt.target)) {
      valueVars.set(stmt.target, evalExpression(stmt.value, null));
    }
  }

  return assembleCompiledMessages({
    surfaceId,
    activeCatalogId,
    sawSurfaceDirective,
    explicitSurfaceCatalog,
    sendDataModel,
    components,
    dataWrites,
    trailingMessages,
  });
}
