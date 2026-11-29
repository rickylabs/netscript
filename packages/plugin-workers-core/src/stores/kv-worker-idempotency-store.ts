import type {
  AtomicCheck,
  AtomicMutation,
  AtomicResult,
  KvEntry,
  KvKey,
  KvSetOptions,
} from '@netscript/kv';
import {
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyAppliedMetadata,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyPort,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
  type WorkerResolvedIdempotencyKey,
} from '../runtime/mod.ts';
import {
  type ActiveClaim,
  type AppliedMarker,
  assertDurableKv,
  buildAppliedMarker,
  readTtlEnv,
  toAlreadyAppliedClaim,
  toAlreadyAppliedQuarantineResult,
  toQuarantinedClaim,
} from './kv-worker-idempotency-markers.ts';

export type {
  AtomicCheck,
  AtomicMutation,
  AtomicResult,
  KvEntry,
  KvKey,
  KvSetOptions,
} from '@netscript/kv';

const DEFAULT_ACTIVE_TTL_MS = 15 * 60_000;
const DEFAULT_APPLIED_TTL_MS = 24 * 60 * 60_000;
const ACTIVE_TTL_ENV = 'NETSCRIPT_WORKERS_IDEMPOTENCY_ACTIVE_TTL_MS';
const APPLIED_TTL_ENV = 'NETSCRIPT_WORKERS_IDEMPOTENCY_APPLIED_TTL_MS';
const DEFAULT_PREFIX: KvKey = ['workers', 'idempotency'];
const CLAIM_ATTEMPTS = 3;

/** Minimal durable KV shape required by worker applied-keys storage. */
export interface WorkerIdempotencyKvStore {
  /** Read a stored entry. */
  get<T = unknown>(key: KvKey): Promise<KvEntry<T> | null>;
  /** Store a value with optional TTL. */
  set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void>;
  /** Delete a key. */
  delete(key: KvKey): Promise<void>;
  /** Return whether a key currently exists. */
  has(key: KvKey): Promise<boolean>;
  /** Optional compare-and-swap operation used for first-wins claims. */
  atomic?(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult>;
  /** Optional prefix scan used to list quarantined deliveries for operators. */
  list?<T = unknown>(selector: { prefix: KvKey; limit?: number }): AsyncIterable<KvEntry<T>>;
}

/** Options for creating the worker KV idempotency store. */
export type KvWorkerIdempotencyStoreOptions = Readonly<{
  /** Shared durable KV handle used by the worker runtime. */
  kv: WorkerIdempotencyKvStore;
  /** Key prefix used for all worker idempotency entries. */
  prefix?: KvKey;
  /** Active claim TTL in milliseconds. */
  activeTtlMs?: number;
  /** Applied marker TTL in milliseconds. */
  appliedTtlMs?: number;
  /** Clock used for marker metadata. */
  now?: () => Date;
}>;

/** Durable KV-backed applied-keys and quarantine store for worker jobs and tasks. */
export class KvWorkerIdempotencyStore implements WorkerIdempotencyPort {
  readonly #kv: WorkerIdempotencyKvStore;
  readonly #prefix: KvKey;
  readonly #activeTtlMs: number;
  readonly #appliedTtlMs: number;
  readonly #now: () => Date;

  /** Create a store over the shared workers KV handle. */
  constructor(options: KvWorkerIdempotencyStoreOptions) {
    assertDurableKv(options.kv);
    this.#kv = options.kv;
    this.#prefix = options.prefix ?? DEFAULT_PREFIX;
    this.#activeTtlMs = options.activeTtlMs ?? readTtlEnv(ACTIVE_TTL_ENV) ?? DEFAULT_ACTIVE_TTL_MS;
    this.#appliedTtlMs = options.appliedTtlMs ?? readTtlEnv(APPLIED_TTL_ENV) ??
      DEFAULT_APPLIED_TTL_MS;
    this.#now = options.now ?? (() => new Date());
  }

  /** Claim the resolved applied key for a single delivery. */
  async claim(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim> {
    const resolved = await resolveWorkerIdempotencyKey(input);
    if (this.#kv.atomic) {
      return await this.#atomicClaim(resolved, input);
    }
    return await this.#sequentialClaim(resolved, input);
  }

  /** Mark a claimed key as applied for the configured or supplied TTL, linking execution metadata. */
  async markApplied(
    key: string,
    ttlMs: number = this.#appliedTtlMs,
    token?: string,
    metadata?: WorkerIdempotencyAppliedMetadata,
  ): Promise<void> {
    const activeKey = this.#activeKey(key);
    const appliedKey = this.#appliedKey(key);
    const pendingKey = this.#pendingCompleteKey(key);
    const trackPending = Boolean(metadata?.executionId);
    const active = (token || trackPending) ? await this.#kv.get<ActiveClaim>(activeKey) : null;
    if (token && active?.value.token !== token) throw new Error('Worker idempotency claim lost');
    const messageId = active?.value.messageId;
    // The receipt proof outlives every caller-key guard: only this receipt may consume it.
    const receiptKey = trackPending && messageId ? this.#receiptKey(key, messageId) : undefined;
    const appliedMarker = buildAppliedMarker(this.#now().toISOString(), token, metadata, messageId);
    const mutations: AtomicMutation[] = [{ type: 'delete', key: activeKey }];
    if (ttlMs > 0) {
      mutations.push({ type: 'set', key: appliedKey, value: appliedMarker, expireIn: ttlMs });
    } else {
      mutations.push({ type: 'delete', key: appliedKey });
    }
    if (trackPending) {
      mutations.push({ type: 'set', key: pendingKey, value: appliedMarker });
    }
    if (receiptKey) {
      mutations.push({ type: 'set', key: receiptKey, value: appliedMarker });
    }

    if (this.#kv.atomic) {
      let result: AtomicResult;
      try {
        result = await this.#kv.atomic(
          token ? [{ key: activeKey, versionstamp: active!.versionstamp }] : [],
          mutations,
        );
      } catch (error) {
        if (
          (ttlMs > 0 || trackPending) &&
          await this.#isCommittedApplied([appliedKey, pendingKey, receiptKey], token)
        ) {
          return;
        }
        throw error;
      }
      if (!result.ok) throw new Error('Worker idempotency claim lost');
      return;
    }

    if (trackPending) {
      await this.#kv.set(pendingKey, appliedMarker);
    }
    if (receiptKey) {
      await this.#kv.set(receiptKey, appliedMarker);
    }
    await this.#kv.delete(activeKey);
    if (ttlMs > 0) {
      try {
        await this.#kv.set(appliedKey, appliedMarker, { expireIn: ttlMs });
      } catch (error) {
        if (await this.#isCommittedApplied([appliedKey, pendingKey, receiptKey], token)) return;
        throw error;
      }
    } else {
      await this.#kv.delete(appliedKey);
    }
  }

  /**
   * Clear the no-TTL pending-completion guard once the linked execution row commits, and consume
   * the applied proof of the receipt named by `messageId` when it links the same execution.
   */
  async clearPendingCompletion(
    key: string,
    executionId?: string,
    messageId?: string,
  ): Promise<void> {
    const keys = [this.#pendingCompleteKey(key)];
    if (messageId) keys.push(this.#receiptKey(key, messageId));
    const entries = await Promise.all(keys.map((kvKey) => this.#kv.get<AppliedMarker>(kvKey)));
    const stale: AtomicCheck[] = [];
    entries.forEach((entry, index) => {
      if (entry && (executionId === undefined || entry.value.executionId === executionId)) {
        stale.push({ key: keys[index], versionstamp: entry.versionstamp });
      }
    });
    if (stale.length === 0) return;
    if (!this.#kv.atomic) {
      for (const { key: staleKey } of stale) await this.#kv.delete(staleKey);
      return;
    }
    await this.#kv.atomic(
      stale,
      stale.map(({ key: staleKey }): AtomicMutation => ({ type: 'delete', key: staleKey })),
    );
  }

  /** Read-only check for existing durable settlement without acquiring a new active claim. */
  async inspect(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim | null> {
    return await this.#settledClaim(await resolveWorkerIdempotencyKey(input), input.messageId);
  }

  /**
   * Durably record a quarantine entry when post-effect `markApplied` could not be confirmed.
   * Checks for an already-committed applied or pending marker first and stores quarantine without TTL.
   */
  async quarantine(
    record: WorkerIdempotencyQuarantineRecord,
  ): Promise<WorkerIdempotencyQuarantineResult> {
    const activeKey = this.#activeKey(record.key);
    const quarantinedKey = this.#quarantinedKey(record.key);
    const verify = () => this.#verifyQuarantineAfterError(record.key, record.messageId);

    if (this.#kv.atomic) {
      for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
        const [active, settled] = await Promise.all([
          this.#kv.get<ActiveClaim>(activeKey),
          this.#committedSettlement(record.key, record.messageId),
        ]);
        if (settled) return settled;

        const checks = this.#absentSettlementChecks(record.key, record.messageId);
        const mutations: AtomicMutation[] = [
          { type: 'set', key: quarantinedKey, value: record },
        ];
        if (active && (record.token === undefined || active.value.token === record.token)) {
          checks.push({ key: activeKey, versionstamp: active.versionstamp });
          mutations.push({ type: 'delete', key: activeKey });
        }

        let result: AtomicResult;
        try {
          result = await this.#kv.atomic(checks, mutations);
        } catch (error) {
          const verified = await verify();
          if (verified) return verified;
          throw error;
        }
        if (result.ok) return { status: 'quarantined', record };
      }
      const settled = await verify();
      if (settled) return settled;
      throw new Error('Worker idempotency quarantine conflict');
    }

    const settled = await this.#committedSettlement(record.key, record.messageId);
    if (settled) return settled;
    try {
      await this.#kv.set(quarantinedKey, record);
    } catch (error) {
      const verified = await verify();
      if (verified) return verified;
      throw error;
    }
    const active = await this.#kv.get<ActiveClaim>(activeKey);
    if (active && (record.token === undefined || active.value.token === record.token)) {
      await this.#kv.delete(activeKey);
    }
    return { status: 'quarantined', record };
  }

  /** Read a durable quarantine record for one idempotency key, if present. */
  async getQuarantined(key: string): Promise<WorkerIdempotencyQuarantineRecord | null> {
    const entry = await this.#kv.get<WorkerIdempotencyQuarantineRecord>(this.#quarantinedKey(key));
    return entry?.value ?? null;
  }

  /** List durable post-effect quarantine records for operator inspection. */
  async listQuarantined(limit?: number): Promise<WorkerIdempotencyQuarantineRecord[]> {
    if (!this.#kv.list) return [];
    const records: WorkerIdempotencyQuarantineRecord[] = [];
    for await (
      const entry of this.#kv.list<WorkerIdempotencyQuarantineRecord>({
        prefix: [...this.#prefix, 'quarantined'],
        limit,
      })
    ) {
      if (entry.value) records.push(entry.value);
    }
    return records;
  }

  /** Release only the current owner when a claim token is supplied. */
  async release(key: string, token?: string): Promise<void> {
    const activeKey = this.#activeKey(key);
    if (!token) return await this.#kv.delete(activeKey);
    const active = await this.#kv.get<ActiveClaim>(activeKey);
    if (active?.value.token !== token) return;
    if (this.#kv.atomic) {
      await this.#kv.atomic(
        [{ key: activeKey, versionstamp: active.versionstamp }],
        [{ type: 'delete', key: activeKey }],
      );
    } else {
      await this.#kv.delete(activeKey);
    }
  }

  async #atomicClaim(
    resolved: WorkerResolvedIdempotencyKey,
    input: WorkerIdempotencyInput,
  ): Promise<WorkerIdempotencyClaim> {
    const activeKey = this.#activeKey(resolved.key);
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      const [active, settled] = await Promise.all([
        this.#kv.get<ActiveClaim>(activeKey),
        this.#settledClaim(resolved, input.messageId),
      ]);
      if (settled) return settled;
      // Only a newer broker lease for this exact message can replace a live marker.
      // Caller-key duplicates from other messages must still wait for its owner.
      if (
        active && !(input.messageId && active.value.messageId === input.messageId &&
          Number.isSafeInteger(input.deliveryCount) && input.deliveryCount! > 1 &&
          input.deliveryCount! > (active.value.deliveryCount ?? 1))
      ) {
        return { ...resolved, claimed: false, alreadyApplied: false };
      }
      const marker = this.#marker(resolved, input);
      const result = await this.#kv.atomic!(
        [
          { key: activeKey, versionstamp: active?.versionstamp ?? null },
          ...this.#absentSettlementChecks(resolved.key, input.messageId),
        ],
        [{ type: 'set', key: activeKey, value: marker, expireIn: this.#activeTtlMs }],
      );
      if (result.ok) {
        return { ...resolved, claimed: true, alreadyApplied: false, token: marker.token };
      }
    }
    return (await this.#settledClaim(resolved, input.messageId)) ??
      { ...resolved, claimed: false, alreadyApplied: false };
  }

  async #sequentialClaim(
    resolved: WorkerResolvedIdempotencyKey,
    input: WorkerIdempotencyInput,
  ): Promise<WorkerIdempotencyClaim> {
    const activeKey = this.#activeKey(resolved.key);
    const settled = await this.#settledClaim(resolved, input.messageId);
    if (settled) return settled;
    if (await this.#kv.has(activeKey)) {
      return { ...resolved, claimed: false, alreadyApplied: false };
    }
    const marker = this.#marker(resolved, input);
    await this.#kv.set(activeKey, marker, { expireIn: this.#activeTtlMs });
    return { ...resolved, claimed: true, alreadyApplied: false, token: marker.token };
  }

  #marker(resolved: WorkerResolvedIdempotencyKey, input: WorkerIdempotencyInput): ActiveClaim {
    return {
      claimedAt: this.#now().toISOString(),
      source: resolved.source,
      token: crypto.randomUUID(),
      messageId: input.messageId,
      deliveryCount: input.deliveryCount ?? 1,
    };
  }

  #activeKey(key: string): KvKey {
    return [...this.#prefix, 'active', key];
  }

  #pendingCompleteKey(key: string): KvKey {
    return [...this.#prefix, 'pending-complete', key];
  }

  #appliedKey(key: string): KvKey {
    return [...this.#prefix, 'applied', key];
  }

  #quarantinedKey(key: string): KvKey {
    return [...this.#prefix, 'quarantined', key];
  }

  /** Durable applied proof for one queue receipt, kept until that receipt consumes it. */
  #receiptKey(key: string, messageId: string): KvKey {
    return [...this.#prefix, 'receipt', key, messageId];
  }

  /** Read every durable settlement marker for a key, plus the delivering receipt's own proof. */
  async #readSettlement(key: string, messageId?: string) {
    const [receipt, applied, pending, quarantined] = await Promise.all([
      messageId ? this.#kv.get<AppliedMarker>(this.#receiptKey(key, messageId)) : null,
      this.#kv.get<AppliedMarker>(this.#appliedKey(key)),
      this.#kv.get<AppliedMarker>(this.#pendingCompleteKey(key)),
      this.#kv.get<WorkerIdempotencyQuarantineRecord>(this.#quarantinedKey(key)),
    ]);
    return { receipt, applied, pending, quarantined };
  }

  /** Non-claim response for existing settlement; this receipt's own proof takes precedence. */
  async #settledClaim(
    resolved: WorkerResolvedIdempotencyKey,
    messageId?: string,
  ): Promise<WorkerIdempotencyClaim | null> {
    const { receipt, applied, pending, quarantined } = await this.#readSettlement(
      resolved.key,
      messageId,
    );
    if (receipt) return toAlreadyAppliedClaim(resolved, receipt.value, false, true);
    if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
    if (pending) return toAlreadyAppliedClaim(resolved, pending.value, true);
    if (quarantined) return toQuarantinedClaim(resolved, quarantined.value);
    return null;
  }

  /** Committed settlement seen by a quarantine attempt, or `null` when none exists yet. */
  async #committedSettlement(
    key: string,
    messageId?: string,
  ): Promise<WorkerIdempotencyQuarantineResult | null> {
    const { receipt, applied, pending, quarantined } = await this.#readSettlement(key, messageId);
    const marker = receipt ?? pending ?? applied;
    if (marker) return toAlreadyAppliedQuarantineResult(marker.value);
    if (quarantined) return { status: 'quarantined', record: quarantined.value };
    return null;
  }

  /** Atomic checks asserting that no settlement marker exists for a key or receipt. */
  #absentSettlementChecks(key: string, messageId?: string): AtomicCheck[] {
    const keys = [this.#pendingCompleteKey(key), this.#appliedKey(key), this.#quarantinedKey(key)];
    if (messageId) keys.push(this.#receiptKey(key, messageId));
    return keys.map((kvKey) => ({ key: kvKey, versionstamp: null }));
  }

  /** Read-only verification after an ambiguous write failure; preserves original error on read fault. */
  async #isCommittedApplied(
    keys: readonly (KvKey | undefined)[],
    token?: string,
  ): Promise<boolean> {
    try {
      const entries = await Promise.all(
        keys.map((kvKey) => kvKey ? this.#kv.get<AppliedMarker>(kvKey) : null),
      );
      return entries.some((entry) =>
        entry !== null && (token === undefined || entry.value.token === token)
      );
    } catch {
      return false;
    }
  }

  async #verifyQuarantineAfterError(
    key: string,
    messageId?: string,
  ): Promise<WorkerIdempotencyQuarantineResult | null> {
    try {
      return await this.#committedSettlement(key, messageId);
    } catch {
      return null;
    }
  }
}
