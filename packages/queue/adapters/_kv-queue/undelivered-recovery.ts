/**
 * Bounded per-queue recovery scheduler for Deno KV native `keysIfUndelivered`
 * fallback entries after a handler rejects with {@link QueueReceiptRetainedError}.
 *
 * Timers exist only while a queue has retained receipts and an active listener,
 * and are cleared synchronously on clean delivery, route removal, or close.
 *
 * @module
 */

const INITIAL_SWEEP_DELAY_MS = 150;
const MAX_SWEEP_DELAY_MS = 2_000;

/**
 * How long a retained receipt stays tracked without being retained again or delivered here.
 * Deno KV's default native retry schedule (100 ms to 60 s) is exhausted after about 96 s, so a
 * receipt still unseen well after that was either recovered by an earlier sweep or settled by a
 * peer listener on the same database.
 */
export const RETAINED_RECEIPT_HORIZON_MS: number = 5 * 60_000;

/** Optional limits for {@link KvUndeliveredRecoveryController}. */
export type KvUndeliveredRecoveryOptions = Readonly<{
  /** Retention horizon for a tracked receipt; defaults to {@link RETAINED_RECEIPT_HORIZON_MS}. */
  retentionHorizonMs?: number;
  /** Clock used to age tracked receipts. */
  now?: () => number;
}>;

/** Tracks retained receipts per queue and sweeps native undelivered entries until resolved. */
export class KvUndeliveredRecoveryController {
  readonly #retainedMessages = new Map<string, Map<string, number>>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #inFlight = new Set<string>();
  readonly #horizonMs: number;
  readonly #now: () => number;

  constructor(
    private readonly hasRoute: (queueName: string) => boolean,
    private readonly recover: (queueName: string) => Promise<number>,
    options: KvUndeliveredRecoveryOptions = {},
  ) {
    this.#horizonMs = options.retentionHorizonMs ?? RETAINED_RECEIPT_HORIZON_MS;
    this.#now = options.now ?? Date.now;
  }

  /** Record a retained receipt and arm bounded undelivered recovery for `queueName`. */
  trackRetained(queueName: string, messageId: string): void {
    let ids = this.#retainedMessages.get(queueName);
    if (!ids) {
      ids = new Map();
      this.#retainedMessages.set(queueName, ids);
    }
    ids.set(messageId, this.#now());
    if (!this.#timers.has(queueName) && !this.#inFlight.has(queueName)) {
      this.#arm(queueName, INITIAL_SWEEP_DELAY_MS);
    }
  }

  /** Clear one message after a clean delivery; disarms the queue timer when empty. */
  clearMessage(queueName: string, messageId: string): void {
    const ids = this.#retainedMessages.get(queueName);
    if (!ids) return;
    ids.delete(messageId);
    if (ids.size === 0) this.clearQueue(queueName);
  }

  /** Synchronously stop undelivered recovery for one queue name. */
  clearQueue(queueName: string): void {
    this.#retainedMessages.delete(queueName);
    const timer = this.#timers.get(queueName);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#timers.delete(queueName);
    }
  }

  /** Synchronously stop all undelivered recovery timers across the dispatcher. */
  clearAll(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#retainedMessages.clear();
  }

  /** Drop receipts tracked past the horizon; returns whether any remain for `queueName`. */
  #pruneExpired(queueName: string): boolean {
    const ids = this.#retainedMessages.get(queueName);
    if (!ids) return false;
    const cutoff = this.#now() - this.#horizonMs;
    for (const [messageId, retainedAt] of ids) {
      if (retainedAt <= cutoff) ids.delete(messageId);
    }
    if (ids.size > 0) return true;
    this.#retainedMessages.delete(queueName);
    return false;
  }

  #arm(queueName: string, delayMs: number): void {
    if (this.#timers.has(queueName) || this.#inFlight.has(queueName)) return;
    const timer = setTimeout(() => {
      this.#timers.delete(queueName);
      if (!this.hasRoute(queueName) || !this.#retainedMessages.get(queueName)?.size) return;
      this.#inFlight.add(queueName);
      void this.recover(queueName).catch(() => 0).finally(() => {
        this.#inFlight.delete(queueName);
        if (this.hasRoute(queueName) && this.#pruneExpired(queueName)) {
          this.#arm(queueName, Math.min(delayMs * 2, MAX_SWEEP_DELAY_MS));
        }
      });
    }, delayMs);
    this.#timers.set(queueName, timer);
  }
}
