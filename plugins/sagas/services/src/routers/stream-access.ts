/**
 * Access to the live saga event stream: which subscriptions open, which events they receive and
 * which data leaves the service.
 *
 * @module
 */

import { abortable } from '@std/async';
import type { AuthzDecision, Principal } from '@netscript/service/auth';
import { SagaSSEEventSchema } from '@netscript/plugin-sagas-core/contracts/v1';
import type { SagaSSEEvent } from '@netscript/plugin-sagas-core/domain';

/** Time the hook has for one decision when the service sets no other limit. */
const STREAM_DECISION_TIMEOUT_MS = 5_000;

/** One decision asked of a {@link SagaStreamAuthorizerPort}. */
export interface SagaStreamAuthzRequest {
  /**
   * Principal the service authenticated when the connection started; absent when the service is
   * public.
   */
  readonly principal?: Principal;
  /** Saga name the subscriber filters on; absent when it asks for every saga. */
  readonly sagaName?: string;
  /**
   * Event about to be sent, complete with payload and headers. Absent while the subscription
   * opens.
   */
  readonly event?: SagaSSEEvent;
  /**
   * Ends when the subscriber disconnects or the five seconds for this decision are over. Pass it
   * to the I/O of the hook.
   */
  readonly signal?: AbortSignal;
}

/**
 * Decision about one subscription or one event.
 *
 * `{ allow: true }` sends the event without payload and headers. `{ allow: true, event }` sends
 * the given event as it is.
 */
export type SagaStreamDecision =
  | AuthzDecision
  | { readonly allow: true; readonly event: SagaSSEEvent };

/**
 * Authorization boundary of `GET /subscribe`.
 *
 * The service asks once before a subscription opens and once for each event of that subscription,
 * including replayed events. A refused subscription answers 401 without a principal and 403 with
 * one. A refused event is withheld and the subscription continues. When the hook throws, takes
 * longer than five seconds or returns anything other than a {@link SagaStreamDecision}, the
 * subscription ends with 503 and the event is not sent.
 *
 * The stream ends with 401 at the first event after `principal.claims.exp`. The principal is the
 * one from the start of the connection, so an app that takes rights away during a connection
 * checks that inside `authorize()`.
 *
 * @example
 * ```ts
 * import type { SagaStreamAuthorizerPort } from '@netscript/plugin-sagas/service';
 *
 * const streamAuthorizer: SagaStreamAuthorizerPort = {
 *   authorize: ({ principal, event }) => {
 *     if (!principal?.roles.includes('support')) return { allow: false, reason: 'support-only' };
 *     return event === undefined ? { allow: true } : { allow: true, event };
 *   },
 * };
 * ```
 */
export interface SagaStreamAuthorizerPort {
  /** Decide about a subscription, or about one event of it. */
  authorize(request: SagaStreamAuthzRequest): Promise<SagaStreamDecision> | SagaStreamDecision;
}

/** Event data that is sent without a hook: message metadata, never payload or headers. */
const METADATA_FIELDS = ['messageType', 'correlationId', 'correlationKey'] as const;

/** Reject a hook that could not decide anything, before the service listens. */
export function assertSagaStreamAuthorizer(value: SagaStreamAuthorizerPort | undefined): void {
  if (value !== undefined && typeof value?.authorize !== 'function') {
    throw new TypeError('streamAuthorizer requires an authorize(request) method.');
  }
}

/**
 * Ask the hook about one subscription or event; without a hook every metadata event is allowed.
 *
 * Rejects when the hook throws, exceeds `timeoutMs`, or answers with anything but a decision.
 */
export async function decideSagaStream(
  authorizer: SagaStreamAuthorizerPort | undefined,
  request: Omit<SagaStreamAuthzRequest, 'signal'>,
  { signal, timeoutMs = STREAM_DECISION_TIMEOUT_MS }: Readonly<{
    /** Ends with the connection of the subscriber. */
    signal?: AbortSignal;
    /** Time limit of this decision. */
    timeoutMs?: number;
  }> = {},
): Promise<SagaStreamDecision> {
  if (authorizer === undefined) return { allow: true };
  signal?.throwIfAborted();
  // A stream asks once per event, so each decision releases its timer and its listener.
  const lifetime = new AbortController();
  const disconnect = () => lifetime.abort(signal?.reason);
  signal?.addEventListener('abort', disconnect, { once: true });
  const timer = setTimeout(
    () => lifetime.abort(new DOMException(`No decision within ${timeoutMs}ms.`, 'TimeoutError')),
    timeoutMs,
  );
  try {
    const decision = authorizer.authorize({ ...request, signal: lifetime.signal });
    return checkedDecision(await abortable(Promise.resolve(decision), lifetime.signal));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', disconnect);
  }
}

/**
 * Take over a valid answer and reject one that allows or refuses nothing, or an event outside the
 * contract. Each field is read once, so what was checked is what the subscriber gets.
 */
function checkedDecision(answer: unknown): SagaStreamDecision {
  if (typeof answer === 'object' && answer !== null) {
    const allow: unknown = Reflect.get(answer, 'allow');
    if (allow === true) {
      const event: unknown = Reflect.get(answer, 'event');
      if (event === undefined) return { allow };
      const checked = SagaSSEEventSchema.safeParse(event);
      if (checked.success) return { allow, event: checked.data };
    } else if (allow === false) {
      const reason: unknown = Reflect.get(answer, 'reason');
      if (typeof reason === 'string') return { allow, reason };
    }
  }
  throw new TypeError('authorize(request) returned no valid decision.');
}

/** Event that leaves the service for an allowed decision. */
export function streamedSagaEvent(
  stored: SagaSSEEvent,
  decision: Extract<SagaStreamDecision, { readonly allow: true }>,
): SagaSSEEvent {
  if ('event' in decision && decision.event !== undefined) return decision.event;
  const { data, ...envelope } = stored;
  if (data === undefined) return envelope;
  const metadata = METADATA_FIELDS.filter((field) => data[field] !== undefined)
    .map((field) => [field, data[field]] as const);
  return { ...envelope, data: Object.fromEntries(metadata) };
}
