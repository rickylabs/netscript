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

/** Tracks retained receipts per queue and sweeps native undelivered entries until resolved. */
export class KvUndeliveredRecoveryController {
  readonly #retainedMessages = new Map<string, Set<string>>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #inFlight = new Set<string>();

  constructor(
    private readonly hasRoute: (queueName: string) => boolean,
    private readonly recover: (queueName: string) => Promise<number>,
  ) {}

  /** Record a retained receipt and arm bounded undelivered recovery for `queueName`. */
  trackRetained(queueName: string, messageId: string): void {
    let ids = this.#retainedMessages.get(queueName);
    if (!ids) {
      ids = new Set();
      this.#retainedMessages.set(queueName, ids);
    }
    ids.add(messageId);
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

  #arm(queueName: string, delayMs: number): void {
    if (this.#timers.has(queueName) || this.#inFlight.has(queueName)) return;
    const timer = setTimeout(() => {
      this.#timers.delete(queueName);
      if (!this.hasRoute(queueName) || !this.#retainedMessages.get(queueName)?.size) return;
      this.#inFlight.add(queueName);
      void this.recover(queueName).catch(() => 0).finally(() => {
        this.#inFlight.delete(queueName);
        if (this.hasRoute(queueName) && this.#retainedMessages.get(queueName)?.size) {
          this.#arm(queueName, Math.min(delayMs * 2, MAX_SWEEP_DELAY_MS));
        }
      });
    }, delayMs);
    this.#timers.set(queueName, timer);
  }
}
