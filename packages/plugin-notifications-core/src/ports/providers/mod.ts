/**
 * Provider and clock ports: non-bivariant `PushProviderAdapter`, existential `registerPushProvider`
 * wrapper, and injectable `NotificationClockPort`.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { DeliveryOutcome, PushProjection, PushUrgency } from '../../domain/delivery/types.ts';

/** Provider-agnostic push delivery request passed to a registered adapter. */
export interface PushDispatchEnvelope<TAddress = unknown> {
  readonly deliveryId: string;
  readonly idempotencyKey: string;
  readonly address: TAddress;
  readonly endpointGeneration: number;
  readonly credentialVersion: string;
  readonly payload: PushProjection;
  /** Strictly positive safe integer seconds (clamped against immutable deadline & window). */
  readonly ttlSeconds: number;
  /** Exact effective deadline instant (used by adapters needing absolute expiry, e.g. APNs). */
  readonly effectiveDeadline: Temporal.Instant;
  readonly urgency: PushUrgency;
  readonly collapseKey?: string;
  readonly correlationId?: string;
}

/** Health probe result for a push provider adapter. */
export interface PushProviderHealth {
  readonly ok: boolean;
  readonly provider: string;
  readonly details?: string;
}

/** Result of validating a provider-specific target address. */
export type AddressValidationResult<TAddress = unknown> =
  | {
    readonly valid: true;
    readonly address: TAddress;
    readonly addressDigest: string;
    readonly credentialVersion: string;
  }
  | {
    readonly valid: false;
    readonly reason: string;
  };

/**
 * Push provider adapter contract using readonly arrow-function properties to prevent TypeScript
 * method-parameter bivariance.
 */
export interface PushProviderAdapter<TAddress> {
  readonly provider: string;
  /** Active credential version identifier used for endpoint health and rotation diagnostics. */
  readonly credentialVersion?: string;
  readonly addressSchema: StandardSchemaV1<TAddress, TAddress>;
  readonly validateAddress: (
    address: TAddress,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly valid: true; readonly addressDigest: string; readonly credentialVersion: string }
    | { readonly valid: false; readonly reason: string }
  >;
  readonly send: (
    request: PushDispatchEnvelope<TAddress>,
    signal?: AbortSignal,
  ) => Promise<DeliveryOutcome>;
  readonly health?: (signal?: AbortSignal) => Promise<PushProviderHealth>;
}

/** Existential registered provider wrapper that validates `unknown` addresses before dispatch. */
export interface RegisteredPushProvider {
  readonly provider: string;
  /** Active credential version identifier used for endpoint health and rotation diagnostics. */
  readonly credentialVersion?: string;
  readonly validateUnknownAddress: (
    rawAddress: unknown,
    signal?: AbortSignal,
  ) => Promise<AddressValidationResult<unknown>>;
  readonly sendUnknown: (
    request: PushDispatchEnvelope<unknown>,
    signal?: AbortSignal,
  ) => Promise<DeliveryOutcome>;
  readonly health?: (signal?: AbortSignal) => Promise<PushProviderHealth>;
}

/**
 * Capture a typed {@linkcode PushProviderAdapter} behind a runtime-validating
 * {@linkcode RegisteredPushProvider} so heterogeneous provider maps cannot widen addresses unsafely.
 */
export function registerPushProvider<TAddress>(
  adapter: PushProviderAdapter<TAddress>,
): RegisteredPushProvider {
  return Object.freeze({
    provider: adapter.provider,
    ...(adapter.credentialVersion !== undefined
      ? { credentialVersion: adapter.credentialVersion }
      : {}),
    validateUnknownAddress: async (
      rawAddress: unknown,
      signal?: AbortSignal,
    ): Promise<AddressValidationResult<unknown>> => {
      const parsed = await adapter.addressSchema['~standard'].validate(rawAddress);
      if (parsed.issues) {
        return {
          valid: false,
          reason: parsed.issues.map((i) => i.message).join('; '),
        };
      }
      const checked = await adapter.validateAddress(parsed.value, signal);
      if (!checked.valid) return checked;
      return {
        valid: true,
        address: parsed.value,
        addressDigest: checked.addressDigest,
        credentialVersion: checked.credentialVersion,
      };
    },
    sendUnknown: async (
      request: PushDispatchEnvelope<unknown>,
      signal?: AbortSignal,
    ): Promise<DeliveryOutcome> => {
      const parsed = await adapter.addressSchema['~standard'].validate(request.address);
      if (parsed.issues) {
        return {
          status: 'invalid_target',
          provider: adapter.provider,
          reasonCode: 'address_schema_invalid',
          attribution: 'target',
        };
      }
      return await adapter.send({ ...request, address: parsed.value }, signal);
    },
    ...(adapter.health ? { health: adapter.health } : {}),
  });
}

/** Injectable clock port (zero ambient `Date` calls). */
export interface NotificationClockPort {
  readonly now: () => Temporal.Instant;
  readonly monotonicMs: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Production system clock backed by `Temporal.Now.instant()` and `performance.now()`. */
export function createSystemNotificationClock(): NotificationClockPort {
  return {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
    sleep: (ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, Math.max(0, ms));
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      }),
  };
}
