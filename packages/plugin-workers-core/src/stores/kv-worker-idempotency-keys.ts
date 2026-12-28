import type { KvKey } from '@netscript/kv';
import type { QuarantineKeys } from './kv-worker-idempotency-quarantine.ts';

/** KV keys of one worker idempotency namespace. */
export class WorkerIdempotencyKeys {
  readonly #prefix: readonly string[];
  /** Shared by every store over the same KV handle and prefix; see `WorkerIdempotencyPort`. */
  readonly recoveryScope: object;

  /** Check the prefix and keep a copy of it. */
  constructor(kv: object, prefix: KvKey) {
    this.#prefix = supportedPrefix(prefix);
    this.recoveryScope = sharedRecoveryScope(kv, this.#prefix);
  }

  /** Claim of the delivery that runs now. */
  active(key: string): KvKey {
    return [...this.#prefix, 'active', key];
  }

  /** Guard that stays until the execution row of an applied run is complete. */
  pendingCompletion(key: string): KvKey {
    return [...this.#prefix, 'pending-complete', key];
  }

  /** Marker of a run that has its final result. */
  applied(key: string): KvKey {
    return [...this.#prefix, 'applied', key];
  }

  /** Record of a run whose settlement could not be confirmed. */
  quarantined(key: string): KvKey {
    return [...this.#prefix, 'quarantined', key];
  }

  /** Prefix of every quarantine record. */
  allQuarantined(): KvKey {
    return [...this.#prefix, 'quarantined'];
  }

  /** Receipt of an accepted trigger. */
  accepted(key: string): KvKey {
    return [...this.#prefix, 'accepted', key];
  }

  /**
   * Both components share one JSON-encoded key part: Redis joins key parts with `:`, so two parts
   * would let `('a', 'b:c')` and `('a:b', 'c')` address the same record.
   */
  settledReceipt(key: string, messageId: string): KvKey {
    return [...this.#prefix, 'settled-receipt', JSON.stringify([key, messageId])];
  }

  /** Keys touched when one delivery is quarantined. */
  forQuarantine(key: string, messageId: string | undefined): QuarantineKeys {
    return {
      active: this.active(key),
      applied: this.applied(key),
      pending: this.pendingCompletion(key),
      quarantined: this.quarantined(key),
      ...(messageId ? { settledReceipt: this.settledReceipt(key, messageId) } : {}),
    };
  }
}

const recoveryScopes = new WeakMap<object, Map<string, object>>();

/** One recovery scope per KV handle and key prefix, shared by every store built over them. */
function sharedRecoveryScope(kv: object, prefix: readonly string[]): object {
  let byPrefix = recoveryScopes.get(kv);
  if (!byPrefix) {
    byPrefix = new Map();
    recoveryScopes.set(kv, byPrefix);
  }
  const id = JSON.stringify(prefix);
  let scope = byPrefix.get(id);
  if (!scope) {
    scope = Object.freeze({ prefix: id });
    byPrefix.set(id, scope);
  }
  return scope;
}

/**
 * Copy a prefix after checking that every adapter addresses it identically. Redis joins key parts
 * with `:` and stringifies them, so `['a', 1]` and `['a', '1']`, or `['a:b']` and `['a', 'b']`, are
 * one Redis key but different Deno KV keys. Only well-formed strings without `:` are accepted:
 * stores encode a lone surrogate as U+FFFD, and byte parts could change after the scope is derived.
 */
function supportedPrefix(prefix: KvKey): readonly string[] {
  const copy = [...prefix];
  for (const part of copy) {
    if (typeof part !== 'string' || part.includes(':') || !part.isWellFormed()) {
      throw new TypeError(
        'Worker idempotency prefix parts must be well-formed strings without ":".',
      );
    }
  }
  return Object.freeze(copy as string[]);
}
