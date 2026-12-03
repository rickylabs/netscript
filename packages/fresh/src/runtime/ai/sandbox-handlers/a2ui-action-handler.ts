/**
 * Route-agnostic `POST` handler for A2UI v1.0 `RendererToAgentMessage` events (`action`,
 * `callAgentFunction`, `rendererFunctionResponse`, `error`).
 *
 * Enforces fail-closed security in strict order:
 * 1. Startup `authorize` guard (throws unless `allowUnauthenticatedDevMode: true`).
 * 2. Raw HTTP body byte cap (`<= 64 KiB`) BEFORE `JSON.parse` + bounded `validateBridgePayload`.
 * 3. CSRF verification (`Origin` / `Sec-Fetch-Site` + optional token verifier).
 * 4. Principal authentication (`authorize(req)`).
 * 5. Normative A2UI v1.0 schema validation (`parseRendererToAgentMessage`).
 * 6. Server-held Surface Capability Ledger & `pendingFunctionCalls` correlation.
 * 7. Atomic single-use Approval Intent consumption for side-effecting actions.
 * 8. `RendererToAgentMessageProcessor` execution with `request.signal` and OTel tracing.
 *
 * @module
 */

import {
  type A2uiAgentFunctionRegistration,
  type A2uiCallerBinding,
  type A2uiRendererEventResult,
  type ActionMessage,
  createRendererToAgentProcessor,
  type ErrorMessage,
  parseRendererToAgentMessage,
  type RendererFunctionCalls,
  type RendererToAgentMessageProcessor,
} from '@netscript/ai/a2ui';
import { getParentContextFromHeaders, hasActiveSpan } from '@netscript/telemetry/context';
import { getActiveContext, getTracer } from '@netscript/telemetry/tracer';
import type {
  McpAppCallSpan,
  McpAppCallSpanKind,
  McpAppCallTraceContext,
  McpAppCallTracer,
} from '../mcp-app-call-handler.ts';
import type {
  A2uiApprovalIntentStore,
  A2uiSurfaceCapabilityLedger,
} from './a2ui-capability-ledger.ts';
import {
  computeCanonicalArgsHash,
  DEFAULT_MAX_JSON_BODY_BYTES,
  readBoundedJsonBody,
  runSandboxAuthorize,
  type SandboxAuthorizeHook,
  type SandboxCsrfOptions,
  sandboxJsonResponse,
  type SandboxPrincipal,
  verifyCsrfRequest,
} from './security-guards.ts';

const A2UI_TRACER = '@netscript/fresh/ai/a2ui';
const SPAN_KIND_SERVER: McpAppCallSpanKind = 1;
const SPAN_STATUS_OK = 1;
const SPAN_STATUS_ERROR = 2;

/** Extracted approval parameters for an incoming A2UI `action` message. */
export interface A2uiResolvedApprovalRequest {
  /** Intent ID to consume from {@link A2uiApprovalIntentStore}. */
  readonly intentId: string;
  /** Bound operation name (defaults to `action.event.name`). */
  readonly operation?: string;
  /** Authoritative arguments hashed against the minted intent's `canonicalArgsHash`. */
  readonly args: unknown;
}

/** Options configuring {@link createA2uiActionHandler}. */
export interface A2uiActionHandlerOptions {
  /**
   * Mandatory request authentication hook. Omitting `authorize` throws at startup unless
   * `allowUnauthenticatedDevMode: true` is explicitly passed.
   */
  readonly authorize?: SandboxAuthorizeHook;
  /** Explicit local-dev opt-out from startup `authorize` enforcement (defaults to `false`). */
  readonly allowUnauthenticatedDevMode?: boolean;
  /** CSRF verification policy applied to incoming POST requests. */
  readonly csrf?: SandboxCsrfOptions;
  /** Maximum accepted raw JSON body size in bytes before `JSON.parse` (default `65_536`). */
  readonly maxBodyBytes?: number;
  /**
   * Server-held Surface Capability Ledger verifying surface ownership, offered actions/functions,
   * and `pendingFunctionCalls` (`functionCallId`) correlation.
   */
  readonly ledger: A2uiSurfaceCapabilityLedger;
  /** Optional single-use atomic approval intent store for side-effecting actions. */
  readonly approvalIntents?: A2uiApprovalIntentStore;
  /**
   * Optional list of action names that MUST present and atomically consume a valid approval intent
   * in `approvalIntents` (any action whose `event.context.approvalIntentId` is supplied is also
   * verified automatically whenever `approvalIntents` is configured).
   */
  readonly requireApprovalForActions?: readonly string[];
  /**
   * Optional custom extractor returning `{ intentId, operation?, args }` for actions that require
   * atomic approval consumption.
   */
  readonly resolveApprovalRequest?: (
    action: ActionMessage['action'],
    principal: SandboxPrincipal,
  ) => A2uiResolvedApprovalRequest | null | undefined;
  /** Optional pre-built processor; otherwise built from `onAction`, `agentFunctions`, etc. */
  readonly processor?: RendererToAgentMessageProcessor;
  /** Handler invoked on authorized `action` messages when `processor` is omitted. */
  readonly onAction?: (
    action: ActionMessage['action'],
    ctx: {
      readonly signal: AbortSignal;
      readonly caller?: A2uiCallerBinding;
      readonly principal?: SandboxPrincipal;
    },
  ) => A2uiRendererEventResult | Promise<A2uiRendererEventResult>;
  /** Registered agent-side functions executed on authorized `callAgentFunction` messages. */
  readonly agentFunctions?: Readonly<Record<string, A2uiAgentFunctionRegistration>>;
  /** Timeout in ms for `callAgentFunction` execution (default `10_000`). */
  readonly agentFunctionTimeoutMs?: number;
  /** Correlator handling `rendererFunctionResponse` and `functionCallId`-scoped `error` messages. */
  readonly rendererFunctionCalls?: RendererFunctionCalls;
  /** Handler invoked on authorized `surfaceId`-scoped `error` messages. */
  readonly onError?: (error: ErrorMessage['error']) => void | Promise<void>;
  /** Optional hook extracting whether the request carried transient user activation. */
  readonly extractUserActivated?: (request: Request) => boolean;
  /** Optional tracer override for tests. */
  readonly tracer?: McpAppCallTracer;
}

function defaultTracer(): McpAppCallTracer {
  const tracer = getTracer(A2UI_TRACER);
  return {
    startSpan(name, options, context) {
      return tracer.startSpan(name, options, context);
    },
  };
}

function parentFromRequest(request: Request): ReturnType<typeof getParentContextFromHeaders> {
  const active = getActiveContext();
  if (hasActiveSpan(active)) return active;
  return getParentContextFromHeaders(Object.fromEntries(request.headers));
}

async function withSpan<T>(
  tracer: McpAppCallTracer,
  spanName: string,
  parentContext: McpAppCallTraceContext,
  run: (span: McpAppCallSpan) => Promise<T>,
): Promise<T> {
  const span = tracer.startSpan(spanName, { kind: SPAN_KIND_SERVER }, parentContext);
  try {
    const result = await run(span);
    span.setStatus({ code: SPAN_STATUS_OK });
    return result;
  } catch (error: unknown) {
    const exception = error instanceof Error ? error : new Error(String(error));
    span.setStatus({ code: SPAN_STATUS_ERROR, message: exception.message });
    span.recordException(exception);
    throw error;
  } finally {
    span.end();
  }
}

function defaultExtractApproval(
  action: ActionMessage['action'],
): A2uiResolvedApprovalRequest | null {
  const context = action.context;
  if (!context || typeof context.approvalIntentId !== 'string') return null;
  const intentId = context.approvalIntentId.trim();
  if (intentId.length === 0) return null;
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (key === 'approvalIntentId') continue;
    args[key] = value;
  }
  return { intentId, operation: action.name, args };
}

/**
 * Create a hardened Fresh-compatible `POST` handler for A2UI v1.0 renderer-to-agent messages.
 *
 * Throws synchronously at construction time if `authorize` is omitted without
 * `allowUnauthenticatedDevMode: true`.
 */
export function createA2uiActionHandler(
  options: A2uiActionHandlerOptions,
): (request: Request) => Promise<Response> {
  if (!options.authorize && options.allowUnauthenticatedDevMode !== true) {
    throw new Error(
      'createA2uiActionHandler requires an `authorize` hook (pass `allowUnauthenticatedDevMode: true` only for local development).',
    );
  }

  const tracer = options.tracer ?? defaultTracer();
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
  const requiredApprovalActions = new Set(options.requireApprovalForActions ?? []);

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed.' }), {
        status: 405,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          allow: 'POST',
          'cache-control': 'no-store',
        },
      });
    }

    // 1. Bounded raw HTTP body read BEFORE JSON.parse + validateBridgePayload.
    const bodyResult = await readBoundedJsonBody(request, maxBodyBytes);
    if (!bodyResult.ok) return bodyResult.response;

    // 2. CSRF verification.
    const csrfFailure = await verifyCsrfRequest(request, options.csrf);
    if (csrfFailure) return csrfFailure;

    // 3. Principal authentication.
    let principal: SandboxPrincipal;
    if (options.authorize) {
      const auth = await runSandboxAuthorize(options.authorize, request);
      if (!auth.ok) return auth.response;
      principal = auth.principal;
    } else {
      principal = { principalId: 'dev-anonymous' };
    }

    // 4. Normative A2UI v1.0 schema parse.
    const parsed = parseRendererToAgentMessage(bodyResult.value);
    if (!parsed.ok) {
      return sandboxJsonResponse(
        { ok: false, error: 'Invalid A2UI v1.0 renderer-to-agent message.' },
        400,
      );
    }
    const msg = parsed.value;

    const spanName = 'action' in msg
      ? 'a2ui.action'
      : 'callAgentFunction' in msg
      ? 'a2ui.agent_function'
      : 'rendererFunctionResponse' in msg
      ? 'a2ui.renderer_response'
      : 'a2ui.error';

    return await withSpan(tracer, spanName, parentFromRequest(request), async (span) => {
      span.setAttributes({
        'a2ui.principal.id': principal.principalId,
      });

      // 5. Server-held Surface Capability Ledger & pendingFunctionCalls authorization.
      if ('action' in msg) {
        const { surfaceId, name: actionName } = msg.action;
        span.setAttributes({
          'a2ui.surface.id': surfaceId,
          'a2ui.action.name': actionName,
        });

        const offered = await options.ledger.isActionOffered({
          surfaceId,
          actionName,
          principalId: principal.principalId,
          tenantId: principal.tenantId,
          sessionId: principal.sessionId,
        });
        if (!offered) {
          span.setAttribute('a2ui.ok', false);
          return sandboxJsonResponse(
            { ok: false, error: `Action "${actionName}" is not authorized on this surface.` },
            403,
          );
        }

        // 6. Atomic single-use Approval Intent verification/consumption.
        const approvalReq = options.resolveApprovalRequest
          ? options.resolveApprovalRequest(msg.action, principal)
          : defaultExtractApproval(msg.action);
        const mustApprove = requiredApprovalActions.has(actionName) || approvalReq != null;

        if (mustApprove) {
          if (!options.approvalIntents || !approvalReq) {
            span.setAttribute('a2ui.ok', false);
            return sandboxJsonResponse(
              { ok: false, error: 'Action requires a valid approval intent.' },
              403,
            );
          }
          let canonicalArgsHash: string;
          try {
            canonicalArgsHash = await computeCanonicalArgsHash(approvalReq.args);
          } catch {
            span.setAttribute('a2ui.ok', false);
            return sandboxJsonResponse(
              { ok: false, error: 'Approval arguments could not be canonicalized.' },
              400,
            );
          }
          const consumed = await options.approvalIntents.consume({
            intentId: approvalReq.intentId,
            surfaceId,
            principalId: principal.principalId,
            tenantId: principal.tenantId,
            sessionId: principal.sessionId,
            operation: approvalReq.operation ?? actionName,
            canonicalArgsHash,
          });
          if (!consumed.ok) {
            span.setAttribute('a2ui.ok', false);
            return sandboxJsonResponse(
              { ok: false, error: `Approval intent rejected (${consumed.reason}).` },
              403,
            );
          }
        }
      } else if ('callAgentFunction' in msg) {
        const { surfaceId, callFunction } = msg.callAgentFunction;
        span.setAttributes({
          'a2ui.surface.id': surfaceId,
          'a2ui.function.name': callFunction['@call'],
        });
        const offered = await options.ledger.isFunctionOffered({
          surfaceId,
          functionName: callFunction['@call'],
          catalogId: callFunction.catalogId,
          principalId: principal.principalId,
          tenantId: principal.tenantId,
          sessionId: principal.sessionId,
        });
        if (!offered) {
          span.setAttribute('a2ui.ok', false);
          return sandboxJsonResponse(
            {
              ok: false,
              error: `Agent function "${callFunction['@call']}" is not authorized on this surface.`,
            },
            403,
          );
        }
      } else if ('rendererFunctionResponse' in msg) {
        const { functionCallId } = msg.rendererFunctionResponse;
        span.setAttributes({ 'a2ui.function_call.id': functionCallId });
        const correlated = await options.ledger.consumePendingFunctionCall({
          functionCallId,
          principalId: principal.principalId,
          tenantId: principal.tenantId,
          sessionId: principal.sessionId,
        });
        if (!correlated) {
          span.setAttribute('a2ui.ok', false);
          return sandboxJsonResponse(
            { ok: false, error: 'Unknown, expired, or unauthorized functionCallId.' },
            403,
          );
        }
      } else if ('error' in msg) {
        const errPayload = msg.error;
        if ('functionCallId' in errPayload && typeof errPayload.functionCallId === 'string') {
          span.setAttributes({ 'a2ui.function_call.id': errPayload.functionCallId });
          const correlated = await options.ledger.consumePendingFunctionCall({
            functionCallId: errPayload.functionCallId,
            principalId: principal.principalId,
            tenantId: principal.tenantId,
            sessionId: principal.sessionId,
          });
          if (!correlated) {
            span.setAttribute('a2ui.ok', false);
            return sandboxJsonResponse(
              { ok: false, error: 'Unknown, expired, or unauthorized functionCallId.' },
              403,
            );
          }
        } else if ('surfaceId' in errPayload && typeof errPayload.surfaceId === 'string') {
          span.setAttributes({ 'a2ui.surface.id': errPayload.surfaceId });
          const owned = await options.ledger.isSurfaceOwned({
            surfaceId: errPayload.surfaceId,
            principalId: principal.principalId,
            tenantId: principal.tenantId,
            sessionId: principal.sessionId,
          });
          if (!owned) {
            span.setAttribute('a2ui.ok', false);
            return sandboxJsonResponse(
              { ok: false, error: 'Surface is not owned by the authenticated principal.' },
              403,
            );
          }
        }
      }

      // 7. Process authorized message through RendererToAgentMessageProcessor with request.signal.
      const processor = options.processor ?? createRendererToAgentProcessor({
        agentFunctions: options.agentFunctions,
        agentFunctionTimeoutMs: options.agentFunctionTimeoutMs,
        rendererFunctionCalls: options.rendererFunctionCalls,
        onAction: options.onAction
          ? (action, ctx) => options.onAction!(action, { ...ctx, principal })
          : undefined,
        onError: options.onError,
      });

      const userActivated = options.extractUserActivated
        ? options.extractUserActivated(request)
        : request.headers.get('x-netscript-user-activation') === '1';

      const caller: A2uiCallerBinding = {
        principalId: principal.principalId,
        ...(principal.sessionId !== undefined ? { sessionId: principal.sessionId } : {}),
      };

      const outcome = await processor.process(msg, {
        signal: request.signal,
        caller,
        userActivated,
      });
      span.setAttribute('a2ui.ok', outcome.handled);
      return sandboxJsonResponse({ ok: true, handled: outcome.handled, replies: outcome.replies });
    });
  };
}
