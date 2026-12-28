/**
 * Renderer-to-agent A2UI v1.0 message processor and `functionCallId` correlation ledger.
 *
 * Correlates `rendererFunctionResponse` and `functionCallId`-scoped `error` messages (which carry
 * no `surfaceId`) strictly to the originating principal/session and pending call ID, and enforces
 * `allowedCallers` & `requiresUserActivation` on `callAgentFunction`.
 *
 * @module
 */

import type {
  ActionMessage,
  AgentFunctionResponseMessage,
  AgentToRendererMessage,
  ErrorMessage,
} from '../domain/messages.ts';
import { parseRendererToAgentMessage } from '../domain/renderer-message-schema.ts';
import { safeName } from '../domain/schema/safe-text.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiFunctionAllowedCaller,
  type A2uiFunctionResponse,
  isA2uiCallerAllowed,
} from '../domain/types.ts';

/** Authenticated caller identity bound to pending function calls and incoming events. */
export interface A2uiCallerBinding {
  /** Authenticated principal subject ID. */
  readonly principalId?: string;
  /** Authenticated session/thread ID. */
  readonly sessionId?: string;
}

/** Error raised by {@link RendererFunctionCalls} on timeout, cancellation, or remote failure. */
export class A2uiFunctionCallError extends Error {
  /** Machine-readable A2UI function call error code. */
  readonly code: string;

  /**
   * Create a typed {@link A2uiFunctionCallError}.
   *
   * @param code Machine-readable error code (`TIMEOUT`, `CANCELLED`, `UNKNOWN_FUNCTION`, etc.).
   * @param message Human-readable diagnostic message.
   */
  constructor(code: string, message: string) {
    super(message);
    this.name = 'A2uiFunctionCallError';
    this.code = code;
  }
}

/** Options configuring {@link createRendererFunctionCalls}. */
export interface RendererFunctionCallsOptions {
  /** Default timeout in milliseconds before a pending call rejects with `TIMEOUT` (default `15_000`). */
  readonly defaultTimeoutMs?: number;
  /** Maximum concurrent pending calls allowed (default `64`). */
  readonly maxPending?: number;
}

/** Correlator tracking pending `callRendererFunction` invocations across turns/requests. */
export interface RendererFunctionCalls {
  /**
   * Register a pending renderer function call and obtain its correlated settlement promise.
   *
   * @param functionCallId Unique call correlation ID.
   * @param options Optional caller binding (`principalId`, `sessionId`), `surfaceId`, and timeout.
   * @returns Promise settling when a matching `rendererFunctionResponse` or `error` arrives.
   */
  readonly register: (
    functionCallId: string,
    options?: A2uiCallerBinding & { readonly surfaceId?: string; readonly timeoutMs?: number },
  ) => Promise<unknown>;
  /**
   * Settle a pending call from an incoming `rendererFunctionResponse` (verifying caller binding).
   *
   * @param response Incoming {@link A2uiFunctionResponse}.
   * @param caller Optional verified caller binding of the HTTP/WS request.
   * @returns `true` if a matching pending call was correlated and settled, `false` otherwise.
   */
  readonly settleResponse: (
    response: A2uiFunctionResponse,
    caller?: A2uiCallerBinding,
  ) => boolean;
  /**
   * Reject a pending call from a `functionCallId`-scoped `error` message.
   *
   * @param functionCallId Target call correlation ID.
   * @param code Error code from the renderer error message.
   * @param message Error message from the renderer error message.
   * @param caller Optional verified caller binding of the HTTP/WS request.
   * @returns `true` if correlated and rejected, `false` otherwise.
   */
  readonly rejectByCallId: (
    functionCallId: string,
    code: string,
    message: string,
    caller?: A2uiCallerBinding,
  ) => boolean;
  /** Current number of unsettled pending calls. */
  readonly pendingCount: () => number;
  /** Cancel all pending calls with `CANCELLED` and clear timers. */
  readonly dispose: () => void;
}

interface PendingEntry {
  readonly principalId?: string;
  readonly sessionId?: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const MAX_TIMEOUT_MS = 2_147_483_647;

function clampTimeoutMs(value: number): number {
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(Math.trunc(value), MAX_TIMEOUT_MS);
}

function callerMatches(entry: PendingEntry, caller: A2uiCallerBinding | undefined): boolean {
  if (entry.principalId !== undefined && entry.principalId !== caller?.principalId) return false;
  if (entry.sessionId !== undefined && entry.sessionId !== caller?.sessionId) return false;
  return true;
}

/**
 * Create a {@link RendererFunctionCalls} correlation ledger for outbound `callRendererFunction`
 * calls, matching responses strictly by `functionCallId` and originating caller binding.
 *
 * @param options Optional timeout and max-pending limits.
 * @returns Correlation ledger.
 * @example
 * ```ts
 * import { createRendererFunctionCalls } from '@netscript/ai/a2ui';
 *
 * const calls = createRendererFunctionCalls({ defaultTimeoutMs: 5_000 });
 * const promise = calls.register('fc-1', { principalId: 'user-1' });
 * calls.settleResponse({ functionCallId: 'fc-1', value: 'ok' }, { principalId: 'user-1' });
 * await promise; // "ok"
 * calls.dispose();
 * ```
 */
export function createRendererFunctionCalls(
  options: RendererFunctionCallsOptions = {},
): RendererFunctionCalls {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
  const maxPending = options.maxPending ?? 64;
  const pending = new Map<string, PendingEntry>();

  const takeAuthorized = (
    functionCallId: string,
    caller: A2uiCallerBinding | undefined,
  ): PendingEntry | undefined => {
    const entry = pending.get(functionCallId);
    if (!entry) return undefined;
    if (!callerMatches(entry, caller)) return undefined;
    pending.delete(functionCallId);
    clearTimeout(entry.timer);
    return entry;
  };

  return {
    register(functionCallId, opts = {}): Promise<unknown> {
      if (pending.has(functionCallId)) {
        return Promise.reject(
          new A2uiFunctionCallError(
            'INVALID_FUNCTION_CALL',
            `Duplicate pending functionCallId "${functionCallId}".`,
          ),
        );
      }
      if (pending.size >= maxPending) {
        return Promise.reject(
          new A2uiFunctionCallError(
            'MAX_PENDING_EXCEEDED',
            `Pending renderer function calls exceeded limit (${maxPending}).`,
          ),
        );
      }
      const timeoutMs = clampTimeoutMs(opts.timeoutMs ?? defaultTimeoutMs);
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(functionCallId);
          reject(
            new A2uiFunctionCallError(
              'TIMEOUT',
              `Renderer function call "${functionCallId}" timed out after ${timeoutMs}ms.`,
            ),
          );
        }, timeoutMs);
        pending.set(functionCallId, {
          principalId: opts.principalId,
          sessionId: opts.sessionId,
          resolve,
          reject,
          timer,
        });
      });
    },
    settleResponse(response, caller): boolean {
      const entry = takeAuthorized(response.functionCallId, caller);
      if (!entry) return false;
      if ('error' in response && response.error !== undefined) {
        entry.reject(new A2uiFunctionCallError(response.error.code, response.error.message));
      } else {
        entry.resolve(response.value);
      }
      return true;
    },
    rejectByCallId(functionCallId, code, message, caller): boolean {
      const entry = takeAuthorized(functionCallId, caller);
      if (!entry) return false;
      entry.reject(new A2uiFunctionCallError(code, message));
      return true;
    },
    pendingCount(): number {
      return pending.size;
    },
    dispose(): void {
      for (const [callId, entry] of pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(
          new A2uiFunctionCallError('CANCELLED', `Renderer function call "${callId}" cancelled.`),
        );
      }
      pending.clear();
    },
  };
}

/** Registered agent-side function definition executed in response to `callAgentFunction`. */
export interface A2uiAgentFunctionRegistration {
  /** Allowed caller constraint (must permit `'renderer'` or `'both'` for `callAgentFunction`). */
  readonly allowedCallers?: A2uiFunctionAllowedCaller;
  /** Whether invocation requires transient user activation flag on the execution context. */
  readonly requiresUserActivation?: boolean;
  /** Async or sync function handler. */
  readonly execute: (
    args: Readonly<Record<string, unknown>>,
    ctx: {
      readonly surfaceId: string;
      readonly signal: AbortSignal;
      readonly caller?: A2uiCallerBinding;
    },
  ) => unknown | Promise<unknown>;
}

/** Result returned by {@link RendererToAgentMessageProcessor.process}. */
export interface A2uiRendererEventResult {
  /** Whether the incoming message was handled. */
  readonly handled: boolean;
  /** Follow-up agent-to-renderer messages produced (e.g. `agentFunctionResponse` or surface patches). */
  readonly replies: readonly AgentToRendererMessage[];
}

/** Options configuring {@link createRendererToAgentProcessor}. */
export interface RendererToAgentProcessorOptions {
  /** Registered agent-side functions keyed by function name (or `catalogId#name`). */
  readonly agentFunctions?: Readonly<Record<string, A2uiAgentFunctionRegistration>>;
  /** Timeout in milliseconds for `callAgentFunction` execution (default `10_000`). */
  readonly agentFunctionTimeoutMs?: number;
  /** Correlator handling `rendererFunctionResponse` and `functionCallId`-scoped `error` messages. */
  readonly rendererFunctionCalls?: RendererFunctionCalls;
  /** Handler invoked on validated `action` messages. */
  readonly onAction?: (
    action: ActionMessage['action'],
    ctx: { readonly signal: AbortSignal; readonly caller?: A2uiCallerBinding },
  ) => A2uiRendererEventResult | Promise<A2uiRendererEventResult>;
  /** Handler invoked on `surfaceId`-scoped `error` messages. */
  readonly onError?: (error: ErrorMessage['error']) => void | Promise<void>;
}

/** Processor handling all 4 normative A2UI v1.0 {@link RendererToAgentMessage} arms. */
export interface RendererToAgentMessageProcessor {
  /**
   * Validate and process an incoming renderer-to-agent message.
   *
   * @param rawMessage Untrusted or typed {@link RendererToAgentMessage}.
   * @param options Optional `signal`, authenticated `caller`, and `userActivated` flag.
   * @returns Processing outcome and any follow-up {@link AgentToRendererMessage} replies.
   */
  readonly process: (
    rawMessage: unknown,
    options?: {
      readonly signal?: AbortSignal;
      readonly caller?: A2uiCallerBinding;
      readonly userActivated?: boolean;
    },
  ) => Promise<A2uiRendererEventResult>;
}

function makeAgentFnResponse(
  functionCallId: string,
  outcome: { readonly value: unknown } | {
    readonly error: { readonly code: string; readonly message: string };
  },
): AgentFunctionResponseMessage {
  return {
    version: A2UI_PROTOCOL_VERSION,
    agentFunctionResponse: 'error' in outcome
      ? { functionCallId, error: outcome.error }
      : { functionCallId, value: outcome.value === undefined ? null : outcome.value },
  };
}

/**
 * Create a {@link RendererToAgentMessageProcessor} for handling validated A2UI v1.0 actions,
 * `callAgentFunction`, `rendererFunctionResponse`, and `error` messages.
 *
 * @param options Function handlers, correlator, action/error callbacks, and timeout settings.
 * @returns Configured renderer-to-agent processor.
 * @example
 * ```ts
 * import { createRendererToAgentProcessor } from '@netscript/ai/a2ui';
 *
 * const proc = createRendererToAgentProcessor({
 *   agentFunctions: {
 *     sum: { execute: (args) => Number(args.a) + Number(args.b) },
 *   },
 * });
 * const res = await proc.process({
 *   version: '1.0',
 *   callAgentFunction: {
 *     surfaceId: 's1',
 *     functionCallId: 'fc-1',
 *     callFunction: { '@call': 'sum', args: { a: 2, b: 3 } },
 *   },
 * });
 * res.handled; // true
 * ```
 */
export function createRendererToAgentProcessor(
  options: RendererToAgentProcessorOptions = {},
): RendererToAgentMessageProcessor {
  const timeoutMs = clampTimeoutMs(options.agentFunctionTimeoutMs ?? 10_000);
  const fns = options.agentFunctions ?? {};

  return {
    async process(rawMessage, execOpts = {}): Promise<A2uiRendererEventResult> {
      const parsed = parseRendererToAgentMessage(rawMessage);
      if (!parsed.ok) {
        return { handled: false, replies: [] };
      }
      const msg = parsed.value;
      const controller = new AbortController();
      const onExternalAbort = (): void => controller.abort(execOpts.signal?.reason);
      if (execOpts.signal) {
        if (execOpts.signal.aborted) {
          controller.abort(execOpts.signal.reason);
        } else {
          execOpts.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }

      try {
        if ('action' in msg) {
          if (!options.onAction) return { handled: false, replies: [] };
          return await options.onAction(msg.action, {
            signal: controller.signal,
            caller: execOpts.caller,
          });
        }

        if ('rendererFunctionResponse' in msg) {
          const correlated = options.rendererFunctionCalls?.settleResponse(
            msg.rendererFunctionResponse,
            execOpts.caller,
          ) ?? false;
          return { handled: correlated, replies: [] };
        }

        if ('error' in msg) {
          const errPayload = msg.error;
          if ('functionCallId' in errPayload && typeof errPayload.functionCallId === 'string') {
            const correlated = options.rendererFunctionCalls?.rejectByCallId(
              errPayload.functionCallId,
              errPayload.code,
              errPayload.message,
              execOpts.caller,
            ) ?? false;
            return { handled: correlated, replies: [] };
          }
          await options.onError?.(errPayload);
          return { handled: true, replies: [] };
        }

        // callAgentFunction
        const { surfaceId, functionCallId, callFunction } = msg.callAgentFunction;
        const fnName = callFunction['@call'];
        const qualifiedKey = callFunction.catalogId
          ? `${callFunction.catalogId}#${fnName}`
          : undefined;
        const registration = qualifiedKey !== undefined
          ? (Object.hasOwn(fns, qualifiedKey) ? fns[qualifiedKey] : undefined)
          : (Object.hasOwn(fns, fnName) ? fns[fnName] : undefined);
        if (!registration) {
          return {
            handled: true,
            replies: [
              makeAgentFnResponse(functionCallId, {
                error: {
                  code: 'UNKNOWN_FUNCTION',
                  message: `Unknown agent function "${safeName(fnName)}".`,
                },
              }),
            ],
          };
        }
        if (!isA2uiCallerAllowed(registration.allowedCallers ?? 'rendererOrAgent', 'renderer')) {
          return {
            handled: true,
            replies: [
              makeAgentFnResponse(functionCallId, {
                error: {
                  code: 'CALLER_NOT_ALLOWED',
                  message: `Agent function "${fnName}" cannot be invoked by renderer.`,
                },
              }),
            ],
          };
        }
        if (registration.requiresUserActivation && execOpts.userActivated !== true) {
          return {
            handled: true,
            replies: [
              makeAgentFnResponse(functionCallId, {
                error: {
                  code: 'USER_ACTIVATION_REQUIRED',
                  message: `Agent function "${fnName}" requires transient user activation.`,
                },
              }),
            ],
          };
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        let timedOut = false;
        const timeoutErr = new A2uiFunctionCallError(
          'TIMEOUT',
          `Agent function "${fnName}" timed out.`,
        );
        try {
          const timeoutPromise = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              timedOut = true;
              reject(timeoutErr);
              controller.abort(timeoutErr);
            }, timeoutMs);
          });
          const value = await Promise.race([
            Promise.resolve().then(() =>
              registration.execute(callFunction.args ?? {}, {
                surfaceId,
                signal: controller.signal,
                caller: execOpts.caller,
              })
            ),
            timeoutPromise,
          ]);
          if (timedOut) {
            return {
              handled: true,
              replies: [
                makeAgentFnResponse(functionCallId, {
                  error: { code: 'TIMEOUT', message: timeoutErr.message },
                }),
              ],
            };
          }
          return { handled: true, replies: [makeAgentFnResponse(functionCallId, { value })] };
        } catch (err) {
          if (timedOut) {
            return {
              handled: true,
              replies: [
                makeAgentFnResponse(functionCallId, {
                  error: { code: 'TIMEOUT', message: timeoutErr.message },
                }),
              ],
            };
          }
          const code = err instanceof A2uiFunctionCallError ? err.code : 'EXECUTION_ERROR';
          const message = err instanceof Error ? err.message : 'Agent function execution failed.';
          return {
            handled: true,
            replies: [makeAgentFnResponse(functionCallId, { error: { code, message } })],
          };
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      } finally {
        execOpts.signal?.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}
