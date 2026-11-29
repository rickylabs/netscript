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
 * Deno KV's default native retry schedule (100 ms to 60 s) is exhausted after about 96 s, and every
 * retained native attempt re-arms tracking just before Deno writes its fallback. A receipt is
 * therefore retired only after a successful sweep that started a full horizon after its last
 * retention: by then its fallback was either recovered by a sweep or never written because a peer
 * listener settled it. A failed sweep never retires anything.
 */
export const RETAINED_RECEIPT_HORIZON_MS: number = 5 * 60_000;

/** Optional limits for {@link KvUndeliveredRecoveryController}. */
export type KvUndeliveredRecoveryOptions = Readonly<{
  /** Retention horizon for a tracked receipt; defaults to {@link RETAINED_RECEIPT_HORIZON_MS}. */
  retentionHorizonMs?: number;
  /** Monotonic clock used to age tracked receipts; defaults to `performance.now()`. */
  now?: () => number;
}>;

/** Tracks retained receipts per queue and sweeps native undelivered entries until resolved. */
export class KvUndeliveredRecoveryController {
  readonly #retainedMessages = new Map<string, Map<string, number>>();
  /** Queues whose startup or resume scan failed and still owe one successful sweep. */
  readonly #owedScans = new Set<string>();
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
    this.#now = options.now ?? (() => performance.now());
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

  /**
   * Sweep `queueName` until one scan succeeds, after a startup or resume scan failed. Fallbacks
   * already in the undelivered keyspace then reach the queue without another listener restart.
   */
  retryScan(queueName: string): void {
    if (!this.hasRoute(queueName)) return; // A late failure for a departed route owes nothing.
    this.#owedScans.add(queueName);
    if (!this.#timers.has(queueName) && !this.#inFlight.has(queueName)) {
      this.#arm(queueName, INITIAL_SWEEP_DELAY_MS);
    }
  }

  /** Clear one message after a clean delivery; disarms the queue timer when empty. */
  clearMessage(queueName: string, messageId: string): void {
    const ids = this.#retainedMessages.get(queueName);
    if (!ids) return;
    ids.delete(messageId);
    if (ids.size === 0 && !this.#owedScans.has(queueName)) this.clearQueue(queueName);
  }

  /** Synchronously stop undelivered recovery for one queue name. */
  clearQueue(queueName: string): void {
    this.#retainedMessages.delete(queueName);
    this.#owedScans.delete(queueName);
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
    this.#owedScans.clear();
  }

  #hasWork(queueName: string): boolean {
    return this.#owedScans.has(queueName) || Boolean(this.#retainedMessages.get(queueName)?.size);
  }

  /** Retire receipts last retained a full horizon before a successful sweep started. */
  #retireSettled(queueName: string, sweepStartedAt: number): void {
    const ids = this.#retainedMessages.get(queueName);
    if (!ids) return;
    for (const [messageId, retainedAt] of ids) {
      if (retainedAt + this.#horizonMs <= sweepStartedAt) ids.delete(messageId);
    }
    if (ids.size === 0) this.#retainedMessages.delete(queueName);
  }

  #arm(queueName: string, delayMs: number): void {
    if (this.#timers.has(queueName) || this.#inFlight.has(queueName)) return;
    const timer = setTimeout(() => {
      this.#timers.delete(queueName);
      if (!this.hasRoute(queueName)) {
        this.#owedScans.delete(queueName);
        return;
      }
      if (!this.#hasWork(queueName)) return;
      this.#inFlight.add(queueName);
      const sweepStartedAt = this.#now();
      void this.recover(queueName).then(() => true, () => false).then((succeeded) => {
        this.#inFlight.delete(queueName);
        if (!this.hasRoute(queueName)) {
          this.#owedScans.delete(queueName);
          return;
        }
        if (succeeded) {
          this.#owedScans.delete(queueName);
          this.#retireSettled(queueName, sweepStartedAt);
        }
        if (this.#hasWork(queueName)) {
          this.#arm(queueName, Math.min(delayMs * 2, MAX_SWEEP_DELAY_MS));
        }
      });
    }, delayMs);
    this.#timers.set(queueName, timer);
  }
}
