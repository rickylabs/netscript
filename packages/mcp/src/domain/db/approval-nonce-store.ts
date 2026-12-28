/** Replay-protection store tracking consumed single-use approval nonces. */
export interface CommandApprovalNonceStore {
  /** Return true when `nonce` has already been consumed and has not expired. */
  has(nonce: string, nowMs?: number): boolean;
  /**
   * Atomically record `nonce` until `expiresAtMs`.
   * Returns `false` if `nonce` was already consumed and unexpired, `true` otherwise.
   */
  consume(nonce: string, expiresAtMs: number, nowMs?: number): boolean;
}

/** Bounded in-memory single-use nonce store shared across all MCP tools in one server instance. */
export class MemoryApprovalNonceStore implements CommandApprovalNonceStore {
  readonly #consumed = new Map<string, number>();
  readonly #maxEntries: number;

  /** Create a bounded nonce store with an optional entry ceiling (default 10,000). */
  constructor(maxEntries = 10_000) {
    this.#maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  #evictExpired(nowMs: number): void {
    for (const [key, expiresAtMs] of this.#consumed) {
      if (expiresAtMs <= nowMs) {
        this.#consumed.delete(key);
      }
    }
  }

  has(nonce: string, nowMs: number = Date.now()): boolean {
    const expiresAtMs = this.#consumed.get(nonce);
    if (expiresAtMs === undefined) return false;
    if (expiresAtMs <= nowMs) {
      this.#consumed.delete(nonce);
      return false;
    }
    return true;
  }

  consume(nonce: string, expiresAtMs: number, nowMs: number = Date.now()): boolean {
    this.#evictExpired(nowMs);
    const existing = this.#consumed.get(nonce);
    if (existing !== undefined && existing > nowMs) {
      return false;
    }
    if (this.#consumed.size >= this.#maxEntries) {
      const oldest = this.#consumed.keys().next().value;
      if (oldest !== undefined) {
        this.#consumed.delete(oldest);
      }
    }
    this.#consumed.set(nonce, expiresAtMs);
    return true;
  }
}
