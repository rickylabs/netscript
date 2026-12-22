import {
  DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS,
  type TriggerIdempotencyTerminalStatus,
} from '../domain/mod.ts';
import type {
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '../ports/mod.ts';

type LeaseEntry = Readonly<{ expiresAt: number }>;
type CompletedLeaseEntry = Readonly<{
  expiresAt: number;
  terminalStatus: TriggerIdempotencyTerminalStatus;
}>;

/** In-memory idempotency store with caller/header/hash key precedence and renewable leases. */
export class MemoryTriggerIdempotencyStore implements TriggerIdempotencyPort {
  readonly #completed = new Map<string, CompletedLeaseEntry>();
  readonly #active = new Map<string, LeaseEntry>();
  readonly #now: () => Date;
  readonly #activeTtlMs: number;

  /** Active claim lease TTL in milliseconds. */
  readonly activeClaimTtlMs: number;

  /** Create an in-memory idempotency store with optional clock and lease hooks. */
  constructor(options: Readonly<{ now?: () => Date; activeTtlMs?: number }> = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#activeTtlMs = options.activeTtlMs ?? DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS;
    this.activeClaimTtlMs = this.#activeTtlMs;
  }

  /** Resolve and claim an idempotency key. */
  async resolveKey(input: TriggerIdempotencyKeyInput): Promise<TriggerIdempotencyClaim> {
    const resolved = await resolveKey(input);
    this.#deleteExpired();
    const completed = this.#completed.get(resolved.key);
    if (completed !== undefined) {
      return {
        ...resolved,
        claimed: false,
        alreadyCompleted: true,
        terminalStatus: completed.terminalStatus,
      };
    }
    if (this.#active.has(resolved.key)) {
      return { ...resolved, claimed: false, alreadyCompleted: false };
    }
    this.#active.set(resolved.key, { expiresAt: this.#now().getTime() + this.#activeTtlMs });
    return { ...resolved, claimed: true };
  }

  /** Renew an active lease for another TTL interval. */
  renew(key: string): Promise<boolean> {
    this.#deleteExpired();
    if (!this.#active.has(key)) return Promise.resolve(false);
    this.#active.set(key, { expiresAt: this.#now().getTime() + this.#activeTtlMs });
    return Promise.resolve(true);
  }

  /** Mark a key as settled for the TTL window, recording its terminal status. */
  markCompleted(
    key: string,
    ttlMs: number,
    terminalStatus: TriggerIdempotencyTerminalStatus = 'completed',
  ): Promise<void> {
    this.#active.delete(key);
    if (ttlMs > 0) {
      this.#completed.set(key, {
        expiresAt: this.#now().getTime() + ttlMs,
        terminalStatus,
      });
    } else {
      this.#completed.delete(key);
    }
    return Promise.resolve();
  }

  /** Release an active key claim. */
  release(key: string): Promise<void> {
    this.#active.delete(key);
    return Promise.resolve();
  }

  /** Clear active and completed key state. */
  clear(): void {
    this.#completed.clear();
    this.#active.clear();
  }

  #deleteExpired(): void {
    const now = this.#now().getTime();
    for (const [key, claim] of this.#completed) {
      if (claim.expiresAt <= now) {
        this.#completed.delete(key);
      }
    }
    for (const [key, claim] of this.#active) {
      if (claim.expiresAt <= now) {
        this.#active.delete(key);
      }
    }
  }
}

async function resolveKey(input: TriggerIdempotencyKeyInput): Promise<
  Omit<TriggerIdempotencyClaim, 'claimed'>
> {
  if (input.event.idempotencyKey !== undefined) {
    return { key: input.event.idempotencyKey, source: 'caller' };
  }
  const headerKey = input.requestHeaders?.['x-idempotency-key'] ??
    input.requestHeaders?.['idempotency-key'];
  if (headerKey !== undefined && headerKey.length > 0) {
    return { key: headerKey, source: 'request-header' };
  }
  // Identical payloads from independent triggers must not share an automatic claim.
  return {
    key: await payloadHash([input.event.triggerId, input.event.payload]),
    source: 'payload-hash',
  };
}

async function payloadHash(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `sha256:${hex}`;
}
