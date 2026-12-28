/**
 * Access to the live saga event stream: which subscriptions open, which events they receive and
 * which data leaves the service.
 *
 * @module
 */

import { abortable } from '@std/async';
import type { AuthzDecision, Principal } from '@netscript/service/auth';
import type { SagaSSEEvent } from '@netscript/plugin-sagas-core/domain';

/** One decision asked of a {@link SagaStreamAuthorizerPort}. */
export interface SagaStreamAuthzRequest {
  /** Principal the service authenticated; absent when the service is public. */
  readonly principal?: Principal;
  /** Saga name the subscriber filters on; absent when it asks for every saga. */
  readonly sagaName?: string;
  /**
   * Event about to be sent, complete with payload and headers. Absent while the subscription
   * opens.
   */
  readonly event?: SagaSSEEvent;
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
 * one. A refused event is withheld and the subscription continues. When the hook throws, the
 * subscription ends and the event is not sent.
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

/** Ask the hook about one subscription or event; without a hook every metadata event is allowed. */
export async function decideSagaStream(
  authorizer: SagaStreamAuthorizerPort | undefined,
  request: SagaStreamAuthzRequest,
  signal?: AbortSignal,
): Promise<SagaStreamDecision> {
  if (authorizer === undefined) return { allow: true };
  const decision = Promise.resolve(authorizer.authorize(request));
  return await (signal ? abortable(decision, signal) : decision);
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
