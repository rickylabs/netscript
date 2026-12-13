/**
 * Pure push endpoint state-transition evaluator (410 retirement, 404 probation, target invalidity).
 *
 * @module
 */

import type { PushEndpointRecord, PushEndpointStatus } from './types.ts';

/** Grace window after endpoint generation activation where bare 404s are treated as transient. */
export const EARLY_404_GRACE_SECONDS: number = 60;

/** Minimum separation between probation 404s before permanent retirement. */
export const PROBATION_404_RETIRE_WINDOW_SECONDS: number = 600;

/** Outcome event fed into {@linkcode evaluateEndpointOutcomeTransition}. */
export type EndpointTransitionEvent =
  | {
    readonly type: 'accepted';
    readonly attemptStartedAt: Temporal.Instant;
    readonly now: Temporal.Instant;
  }
  | { readonly type: 'unregistered'; readonly now: Temporal.Instant }
  | { readonly type: 'target_invalid'; readonly now: Temporal.Instant }
  | { readonly type: 'bare_404'; readonly now: Temporal.Instant };

/** Computed next endpoint state from a CAS-fenced outcome transition. */
export interface EndpointTransitionDecision {
  readonly nextStatus: PushEndpointStatus;
  readonly invalidateGenerationBindings: boolean;
  readonly consecutive404Count: number;
  readonly first404At?: Temporal.Instant;
  readonly last404At?: Temporal.Instant;
  readonly lastAcceptedAt?: Temporal.Instant;
}

/**
 * Evaluate the deterministic next state of a {@linkcode PushEndpointRecord} for a matching
 * `endpointGeneration` outcome.
 */
export function evaluateEndpointOutcomeTransition(
  endpoint: PushEndpointRecord,
  event: EndpointTransitionEvent,
  options?: {
    readonly early404GraceSeconds?: number;
    readonly probationWindowSeconds?: number;
  },
): EndpointTransitionDecision {
  const earlyGrace = options?.early404GraceSeconds ?? EARLY_404_GRACE_SECONDS;
  const probationWindow = options?.probationWindowSeconds ?? PROBATION_404_RETIRE_WINDOW_SECONDS;

  if (endpoint.status === 'retired' || endpoint.status === 'invalid') {
    return {
      nextStatus: endpoint.status,
      invalidateGenerationBindings: false,
      consecutive404Count: endpoint.consecutive404Count,
      first404At: endpoint.first404At,
      last404At: endpoint.last404At,
      lastAcceptedAt: endpoint.lastAcceptedAt,
    };
  }

  if (event.type === 'unregistered') {
    return {
      nextStatus: 'retired',
      invalidateGenerationBindings: true,
      consecutive404Count: endpoint.consecutive404Count,
      first404At: endpoint.first404At,
      last404At: endpoint.last404At,
      lastAcceptedAt: endpoint.lastAcceptedAt,
    };
  }

  if (event.type === 'target_invalid') {
    return {
      nextStatus: 'invalid',
      invalidateGenerationBindings: true,
      consecutive404Count: endpoint.consecutive404Count,
      first404At: endpoint.first404At,
      last404At: endpoint.last404At,
      lastAcceptedAt: endpoint.lastAcceptedAt,
    };
  }

  if (event.type === 'accepted') {
    const clearsProbation = endpoint.status === 'probation' &&
      (!endpoint.first404At ||
        Temporal.Instant.compare(event.attemptStartedAt, endpoint.first404At) >= 0);
    return {
      nextStatus: clearsProbation ? 'active' : endpoint.status,
      invalidateGenerationBindings: false,
      consecutive404Count: clearsProbation ? 0 : endpoint.consecutive404Count,
      first404At: clearsProbation ? undefined : endpoint.first404At,
      last404At: clearsProbation ? undefined : endpoint.last404At,
      lastAcceptedAt: event.now,
    };
  }

  // bare_404
  const ageSeconds = endpoint.generationActivatedAt.until(event.now).total({ unit: 'seconds' });
  if (ageSeconds < earlyGrace) {
    return {
      nextStatus: endpoint.status,
      invalidateGenerationBindings: false,
      consecutive404Count: endpoint.consecutive404Count,
      first404At: endpoint.first404At,
      last404At: endpoint.last404At,
      lastAcceptedAt: endpoint.lastAcceptedAt,
    };
  }

  if (endpoint.status === 'active') {
    return {
      nextStatus: 'probation',
      invalidateGenerationBindings: false,
      consecutive404Count: 1,
      first404At: event.now,
      last404At: event.now,
      lastAcceptedAt: endpoint.lastAcceptedAt,
    };
  }

  // Already in probation
  const sinceLast404 = endpoint.last404At
    ? endpoint.last404At.until(event.now).total({ unit: 'seconds' })
    : probationWindow;
  const acceptedSinceFirst404 = endpoint.lastAcceptedAt && endpoint.first404At
    ? Temporal.Instant.compare(endpoint.lastAcceptedAt, endpoint.first404At) > 0
    : false;

  if (sinceLast404 >= probationWindow && !acceptedSinceFirst404) {
    return {
      nextStatus: 'retired',
      invalidateGenerationBindings: true,
      consecutive404Count: endpoint.consecutive404Count + 1,
      first404At: endpoint.first404At,
      last404At: event.now,
      lastAcceptedAt: endpoint.lastAcceptedAt,
    };
  }

  return {
    nextStatus: 'probation',
    invalidateGenerationBindings: false,
    consecutive404Count: endpoint.consecutive404Count,
    first404At: endpoint.first404At,
    last404At: endpoint.last404At,
    lastAcceptedAt: endpoint.lastAcceptedAt,
  };
}
