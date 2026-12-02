/**
 * A2UI Express v1.0 compiler: lowers parsed `Express.g4` AST into validated
 * `AgentToRendererMessage[]` checked against active catalog schemas.
 *
 * @module
 */

import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import { applyDataModelUpdate } from '../../domain/json-pointer.ts';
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
import {
  ExpressCatalogError,
  ExpressIdCollisionError,
  ExpressValidationError,
} from '../domain/errors.ts';
import { parseExpressProgram } from '../domain/parser.ts';
import {
  assertPropertyBindingsAllowed,
  buildExpressCatalogIndex,
  type ExpressInlineContext,
  lowerCheckRule,
  lowerEventCall,
  lowerFunctionCall,
  lowerTemplateCall,
  normalizeExpressDataPath,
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
  let sendDataModel: boolean | undefined;
  let sawSurfaceDirective = false;

  const declaredVarNames = new Set<string>();
  const componentVarIds = new Set<string>();
  const valueVars = new Map<string, unknown>();
  const usedIds = new Set<string>();
  const components: A2uiComponentNode[] = [];
  const dataWrites: Array<{ readonly path: string; readonly value: unknown }> = [];
  const trailingMessages: AgentToRendererMessage[] = [];
  let fnCallSeq = 0;

  for (const stmt of program.statements) {
    if (stmt.kind === 'assignment' && stmt.targetKind === 'identifier') {
      if (declaredVarNames.has(stmt.target)) {
        throw new ExpressIdCollisionError(stmt.target, stmt.span);
      }
      declaredVarNames.add(stmt.target);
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
        return { '@path': expr.path === '' ? '/' : expr.path };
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
        if (componentVarIds.has(expr.name) || declaredVarNames.has(expr.name)) {
          return valueVars.has(expr.name) ? structuredClone(valueVars.get(expr.name)) : expr.name;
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
        if (!expr.isSystem && expr.callee === 'Event') return lowerEventCall(expr, evalExpression);
        if (!expr.isSystem && expr.callee === 'Template') {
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
      if (expr.kind === 'call' && !expr.isSystem && expr.callee === 'surface') {
        if (sawSurfaceDirective) {
          throw new ExpressValidationError(
            'Multiple surface() directives in one Express block are not permitted.',
            expr.span,
          );
        }
        sawSurfaceDirective = true;
        let posIdx = 0;
        for (const arg of expr.args) {
          const val = evalExpression(arg.value, null);
          const key = arg.name ?? ['surfaceId', 'catalogId', 'sendDataModel'][posIdx++];
          if (key === 'surfaceId') {
            if (typeof val !== 'string' || val.length === 0) {
              throw new ExpressValidationError(
                'surface() surfaceId must be a non-empty string.',
                arg.span,
              );
            }
            surfaceId = val;
          } else if (key === 'catalogId') {
            if (typeof val !== 'string' || !index.byId.has(val)) {
              throw new ExpressCatalogError(
                `Unknown surface catalogId "${String(val)}".`,
                arg.span,
              );
            }
            activeCatalogId = val;
          } else if (key === 'sendDataModel') {
            if (typeof val !== 'boolean') {
              throw new ExpressValidationError(
                'surface() sendDataModel must be a boolean.',
                arg.span,
              );
            }
            sendDataModel = val;
          } else {
            throw new ExpressValidationError(
              `Unknown surface() argument "${String(key)}".`,
              arg.span,
            );
          }
        }
        continue;
      }
      if (expr.kind === 'call' && !expr.isSystem && expr.callee === 'deleteSurface') {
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
        path: normalizeExpressDataPath(stmt.target),
        value: evalExpression(stmt.value, null),
      });
    } else if (
      stmt.value.kind === 'call' && !stmt.value.isSystem &&
      resolveCatalogComponent(index, activeCatalogId, stmt.value.callee)
    ) {
      componentVarIds.add(stmt.target);
      compileComponent(stmt.value, stmt.target, false);
    } else if (
      stmt.value.kind === 'call' && !stmt.value.isSystem && stmt.value.callee !== 'Event' &&
      stmt.value.callee !== 'Template' &&
      !resolveCatalogFunction(index, activeCatalogId, stmt.value.callee)
    ) {
      throw new ExpressValidationError(`Unknown component or function "${stmt.value.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_COMPONENT',
        ...stmt.value.span,
      });
    } else {
      valueVars.set(stmt.target, evalExpression(stmt.value, null));
    }
  }

  const messages: AgentToRendererMessage[] = [];
  if (components.some((c) => c.id === 'root')) {
    let initialDataModel: Readonly<Record<string, unknown>> | undefined;
    const postCreateWrites: Array<{ readonly path: string; readonly value: unknown }> = [];
    for (const write of dataWrites) {
      if (write.value === null) postCreateWrites.push(write);
      else initialDataModel = applyDataModelUpdate(initialDataModel ?? {}, write.path, write.value);
    }
    messages.push({
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: activeCatalogId,
        components,
        ...(initialDataModel !== undefined ? { dataModel: initialDataModel } : {}),
        ...(sendDataModel !== undefined ? { sendDataModel } : {}),
      },
    });
    for (const write of postCreateWrites) {
      messages.push({
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: { surfaceId, path: write.path, value: write.value },
      });
    }
  } else {
    if (components.length > 0) {
      messages.push({
        version: A2UI_PROTOCOL_VERSION,
        updateComponents: { surfaceId, components },
      });
    }
    for (const write of dataWrites) {
      messages.push({
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: { surfaceId, path: write.path, value: write.value },
      });
    }
  }
  messages.push(...trailingMessages);

  for (const msg of messages) {
    const parsed = parseAgentToRendererMessage(msg);
    if (!parsed.ok) {
      throw new ExpressValidationError(
        `Compiled A2UI message failed v1.0 wire validation: ${
          parsed.issues[0]?.message ?? 'unknown error'
        }`,
        { code: 'A2UI_EXPRESS_WIRE_VALIDATION_FAILED' },
      );
    }
  }
  return messages;
}
