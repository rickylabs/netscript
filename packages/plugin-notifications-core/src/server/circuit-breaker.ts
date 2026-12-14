/**
 * Scoped `(provider, credentialId, relayOrigin)` circuit breaker backed by `@netscript/kv`,
 * with small-tenant threshold scaling and single half-open probe leases.
 *
 * @module
 */

import type { KvKey, KvStore } from '@netscript/kv';
import type {
  CircuitBreakerScope,
  CircuitBreakerSnapshot,
  NotificationCircuitBreakerPort,
} from '../ports/security/mod.ts';

/** Configuration for the scoped push circuit breaker. */
export interface CircuitBreakerConfig {
  /** Base credential-failure threshold (scaled by `min(threshold, max(1, activeEndpoints))`). Default `3`. */
  readonly failureThreshold?: number;
  /** Sliding observation window in milliseconds. Default `300_000` (5 min). */
  readonly observationWindowMs?: number;
  /** Open-state cooldown duration in milliseconds. Default `60_000` (60 s). */
  readonly cooldownMs?: number;
  /** Lease duration for a single half-open probe in milliseconds. Default `15_000` (15 s). */
  readonly halfOpenLeaseMs?: number;
  /** KV key prefix. Default `'ns_notif_cb'`. */
  readonly keyPrefix?: string;
}

interface PersistedBreakerDto {
  readonly _v: 1;
  readonly scope: CircuitBreakerScope;
  readonly state: 'closed' | 'open' | 'half_open';
  readonly epoch?: number;
  readonly failureTimestampsMs: readonly number[];
  readonly openedAtMs?: number;
  readonly cooldownUntilMs?: number;
  readonly halfOpenLeaseToken?: string;
  readonly halfOpenLeaseUntilMs?: number;
}

function parseProbeEpoch(token: string | undefined): number | undefined {
  if (!token) return undefined;
  const idx = token.indexOf(':');
  if (idx <= 0) return undefined;
  const parsed = Number.parseInt(token.slice(0, idx), 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function encodeKeySegment(value: string): string {
  return `k_${encodeURIComponent(value).replaceAll('%', '_')}`;
}

function toSnapshot(dto: PersistedBreakerDto): CircuitBreakerSnapshot {
  return {
    scope: dto.scope,
    state: dto.state,
    failureCount: dto.failureTimestampsMs.length,
    ...(dto.openedAtMs !== undefined
      ? { openedAt: Temporal.Instant.fromEpochMilliseconds(dto.openedAtMs) }
      : {}),
    ...(dto.cooldownUntilMs !== undefined
      ? { cooldownUntil: Temporal.Instant.fromEpochMilliseconds(dto.cooldownUntilMs) }
      : {}),
  };
}

/** Create a KV-backed scoped circuit breaker shared across API and processor processes. */
export function createKvCircuitBreaker(
  kv: KvStore,
  config: CircuitBreakerConfig = {},
): NotificationCircuitBreakerPort {
  const baseThreshold = Math.max(1, config.failureThreshold ?? 3);
  const observationWindowMs = Math.max(1_000, config.observationWindowMs ?? 300_000);
  const cooldownMs = Math.max(1_000, config.cooldownMs ?? 60_000);
  const halfOpenLeaseMs = Math.max(1_000, config.halfOpenLeaseMs ?? 15_000);
  const prefix = config.keyPrefix ?? 'ns_notif_cb';

  function keyFor(scope: CircuitBreakerScope): KvKey {
    return [
      prefix,
      encodeKeySegment(scope.provider),
      encodeKeySegment(scope.credentialId),
      encodeKeySegment(scope.relayOrigin),
    ];
  }

  async function casSet(
    key: KvKey,
    versionstamp: string | null,
    next: PersistedBreakerDto,
  ): Promise<boolean> {
    if (kv.atomic) {
      const res = await kv.atomic(
        [{ key, versionstamp }],
        [{ type: 'set', key, value: next }],
      );
      return res.ok;
    }
    await kv.set(key, next);
    return true;
  }

  return {
    checkAdmission: async (scope, now) => {
      const key = keyFor(scope);
      const entry = await kv.get<PersistedBreakerDto>(key);
      const dto = entry?.value;
      if (!dto || dto.state === 'closed') {
        return { allowed: true };
      }
      const nowMs = now.epochMilliseconds;
      if (dto.state === 'open') {
        const cooldownUntil = dto.cooldownUntilMs ?? nowMs;
        if (nowMs < cooldownUntil) {
          return {
            allowed: false,
            retryAfter: Temporal.Duration.from({ milliseconds: cooldownUntil - nowMs }),
          };
        }
        const nextEpoch = (dto.epoch ?? 0) + 1;
        const leaseToken = `${nextEpoch}:${crypto.randomUUID()}`;
        const next: PersistedBreakerDto = {
          ...dto,
          state: 'half_open',
          epoch: nextEpoch,
          halfOpenLeaseToken: leaseToken,
          halfOpenLeaseUntilMs: nowMs + halfOpenLeaseMs,
        };
        const ok = await casSet(key, entry?.versionstamp ?? null, next);
        if (!ok) {
          return {
            allowed: false,
            retryAfter: Temporal.Duration.from({ milliseconds: 1_000 }),
          };
        }
        return { allowed: true, halfOpenLeaseToken: leaseToken };
      }

      const leaseUntil = dto.halfOpenLeaseUntilMs ?? 0;
      if (nowMs < leaseUntil) {
        return {
          allowed: false,
          retryAfter: Temporal.Duration.from({ milliseconds: Math.max(500, leaseUntil - nowMs) }),
        };
      }
      const nextEpoch = (dto.epoch ?? 0) + 1;
      const leaseToken = `${nextEpoch}:${crypto.randomUUID()}`;
      const next: PersistedBreakerDto = {
        ...dto,
        epoch: nextEpoch,
        halfOpenLeaseToken: leaseToken,
        halfOpenLeaseUntilMs: nowMs + halfOpenLeaseMs,
      };
      const ok = await casSet(key, entry?.versionstamp ?? null, next);
      if (!ok) {
        return {
          allowed: false,
          retryAfter: Temporal.Duration.from({ milliseconds: 1_000 }),
        };
      }
      return { allowed: true, halfOpenLeaseToken: leaseToken };
    },

    recordSuccess: async (scope, _now, halfOpenLeaseToken) => {
      const key = keyFor(scope);
      for (let attempt = 0; attempt < 5; attempt++) {
        const entry = await kv.get<PersistedBreakerDto>(key);
        const dto = entry?.value;
        if (!dto) return { transitionedFromOpen: false };
        // S-M2: A tokenless or mismatched in-flight success CANNOT close an open or half_open circuit!
        if (dto.state === 'open') {
          return { transitionedFromOpen: false };
        }
        if (dto.state === 'half_open') {
          if (!halfOpenLeaseToken || dto.halfOpenLeaseToken !== halfOpenLeaseToken) {
            return { transitionedFromOpen: false };
          }
        }
        if (dto.state === 'closed' && dto.failureTimestampsMs.length === 0) {
          return { transitionedFromOpen: false };
        }
        const wasHalfOpen = dto.state === 'half_open';
        const nextEpoch = (dto.epoch ?? 0) + 1;
        const next: PersistedBreakerDto = {
          _v: 1,
          scope,
          state: 'closed',
          epoch: nextEpoch,
          failureTimestampsMs: [],
        };
        const committed = await casSet(key, entry?.versionstamp ?? null, next);
        if (committed) {
          return { transitionedFromOpen: wasHalfOpen };
        }
      }
      return { transitionedFromOpen: false };
    },

    recordCredentialFailure: async (scope, activeEndpointsInScope, now, halfOpenLeaseToken) => {
      const key = keyFor(scope);
      const nowMs = now.epochMilliseconds;
      const effectiveThreshold = Math.min(baseThreshold, Math.max(1, activeEndpointsInScope));
      const probeEpoch = parseProbeEpoch(halfOpenLeaseToken);

      for (let attempt = 0; attempt < 5; attempt++) {
        const entry = await kv.get<PersistedBreakerDto>(key);
        const current = entry?.value;
        const currentEpoch = current?.epoch ?? 0;
        // Ignore stale probe failures whose epoch predates the current breaker state,
        // including legacy pre-epoch UUID-only tokens from older revisions after the breaker
        // has advanced past epoch 0 (unless it is literally the active half_open lease token).
        if (halfOpenLeaseToken !== undefined) {
          const isActiveHalfOpenToken = current?.state === 'half_open' &&
            current.halfOpenLeaseToken === halfOpenLeaseToken;
          if (!isActiveHalfOpenToken) {
            const effectiveProbeEpoch = probeEpoch ?? 0;
            if (effectiveProbeEpoch < currentEpoch) {
              return current ? toSnapshot(current) : { scope, state: 'closed', failureCount: 0 };
            }
          }
        }
        // Ignore stale non-probe failures while half_open so an unrelated in-flight request
        // cannot reopen a probe lease it does not own.
        if (
          current?.state === 'half_open' &&
          halfOpenLeaseToken !== current.halfOpenLeaseToken
        ) {
          return toSnapshot(current);
        }

        const cutoff = nowMs - observationWindowMs;
        const recent = (current?.failureTimestampsMs ?? []).filter((ts) => ts >= cutoff);
        recent.push(nowMs);

        const halfOpenFailed = current?.state === 'half_open' &&
          current.halfOpenLeaseToken === halfOpenLeaseToken;
        const shouldOpen = halfOpenFailed || recent.length >= effectiveThreshold;

        const next: PersistedBreakerDto = shouldOpen
          ? {
            _v: 1,
            scope,
            state: 'open',
            epoch: currentEpoch + 1,
            failureTimestampsMs: recent,
            openedAtMs: nowMs,
            cooldownUntilMs: nowMs + cooldownMs,
          }
          : {
            _v: 1,
            scope,
            state: 'closed',
            epoch: currentEpoch,
            failureTimestampsMs: recent,
          };

        const committed = await casSet(key, entry?.versionstamp ?? null, next);
        if (committed) {
          return toSnapshot(next);
        }
      }
      const fallback = await kv.get<PersistedBreakerDto>(key);
      return fallback ? toSnapshot(fallback.value) : { scope, state: 'closed', failureCount: 0 };
    },

    listSnapshots: async () => {
      const out: CircuitBreakerSnapshot[] = [];
      for await (const entry of kv.list<PersistedBreakerDto>({ prefix: [prefix] })) {
        out.push(toSnapshot(entry.value));
      }
      return out;
    },
  };
}
