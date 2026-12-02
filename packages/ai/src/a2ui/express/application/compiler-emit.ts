/**
 * Internal `surface(...)` directive lowering and final A2UI v1.0 message assembly helpers
 * for {@link compileExpress}.
 *
 * @module
 */

import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { applyDataModelUpdate } from '../../domain/json-pointer.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { A2UI_PROTOCOL_VERSION, type A2uiComponentNode } from '../../domain/types.ts';
import type { ExpressCallNode, ExpressSpan } from '../domain/ast.ts';
import { ExpressCatalogError, ExpressValidationError } from '../domain/errors.ts';
import type { ExpressCatalogIndex, ExpressExprEvaluator } from './compiler-helpers.ts';

/** Staged data write produced by compiling an Express `$path = value` assignment. */
export interface CompiledDataWrite {
  /** Normalized RFC 6901 pointer. */
  readonly path: string;
  /** Evaluated JSON value (or `null` for deletion). */
  readonly value: unknown;
  /** Source span for diagnostic reporting. */
  readonly span: ExpressSpan;
}

/** Parsed arguments of an Express `surface(...)` directive. */
export interface SurfaceDirectiveResult {
  /** Surface identifier if specified. */
  readonly surfaceId?: string;
  /** Explicit catalog identifier if specified. */
  readonly catalogId?: string;
  /** Explicit `sendDataModel` flag if specified. */
  readonly sendDataModel?: boolean;
}

/** Validate and lower a top-level `surface(surfaceId?, catalogId?, sendDataModel?)` directive. */
export function lowerSurfaceDirective(
  expr: ExpressCallNode,
  index: ExpressCatalogIndex,
  evalExpr: ExpressExprEvaluator,
): SurfaceDirectiveResult {
  let surfaceId: string | undefined;
  let catalogId: string | undefined;
  let sendDataModel: boolean | undefined;
  let posIdx = 0;

  for (const arg of expr.args) {
    const val = evalExpr(arg.value, null);
    const key = arg.name ?? ['surfaceId', 'catalogId', 'sendDataModel'][posIdx++];
    if (key === 'surfaceId') {
      if (typeof val !== 'string' || val.length === 0) {
        throw new ExpressValidationError('surface() surfaceId must be a non-empty string.', {
          ...arg.span,
        });
      }
      surfaceId = val;
    } else if (key === 'catalogId') {
      if (typeof val !== 'string' || !index.byId.has(val)) {
        throw new ExpressCatalogError(`Unknown surface catalogId "${String(val)}".`, arg.span);
      }
      catalogId = val;
    } else if (key === 'sendDataModel') {
      if (typeof val !== 'boolean') {
        throw new ExpressValidationError('surface() sendDataModel must be a boolean.', arg.span);
      }
      sendDataModel = val;
    } else {
      throw new ExpressValidationError(`Unknown surface() argument "${String(key)}".`, arg.span);
    }
  }
  return { surfaceId, catalogId, sendDataModel };
}

/** Input required to assemble and wire-validate final compiled A2UI v1.0 messages. */
export interface AssembleCompiledMessagesInput {
  readonly surfaceId: string;
  readonly activeCatalogId: string;
  readonly sawSurfaceDirective: boolean;
  readonly explicitSurfaceCatalog: boolean;
  readonly sendDataModel: boolean | undefined;
  readonly components: readonly A2uiComponentNode[];
  readonly dataWrites: readonly CompiledDataWrite[];
  readonly trailingMessages: readonly AgentToRendererMessage[];
}

/** Assemble and wire-validate the final A2UI v1.0 message sequence for a compiled block. */
export function assembleCompiledMessages(
  input: AssembleCompiledMessagesInput,
): readonly AgentToRendererMessage[] {
  const {
    surfaceId,
    activeCatalogId,
    sawSurfaceDirective,
    explicitSurfaceCatalog,
    sendDataModel,
    components,
    dataWrites,
    trailingMessages,
  } = input;

  const messages: AgentToRendererMessage[] = [];
  const shouldEmitCreateSurface = components.some((c) => c.id === 'root') ||
    (sawSurfaceDirective && (explicitSurfaceCatalog || sendDataModel !== undefined));

  if (shouldEmitCreateSurface) {
    let initialDataModel: Readonly<Record<string, unknown>> | undefined;
    const postCreateWrites: CompiledDataWrite[] = [];
    for (const write of dataWrites) {
      if (write.value === null) {
        postCreateWrites.push(write);
      } else {
        try {
          initialDataModel = applyDataModelUpdate(initialDataModel ?? {}, write.path, write.value);
        } catch (err) {
          throw new ExpressValidationError(
            err instanceof Error ? err.message : 'Invalid data model write.',
            { code: 'A2UI_EXPRESS_INVALID_DATA_PATH', ...write.span },
          );
        }
      }
    }
    messages.push({
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: activeCatalogId,
        ...(components.length > 0 ? { components } : {}),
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
