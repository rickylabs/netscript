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
    const appliedMarker = buildAppliedMarker(this.#now().toISOString(), token, metadata);
    const trackPending = Boolean(metadata?.executionId);
    const mutations: AtomicMutation[] = [{ type: 'delete', key: activeKey }];
    if (ttlMs > 0) {
      mutations.push({ type: 'set', key: appliedKey, value: appliedMarker, expireIn: ttlMs });
    } else {
      mutations.push({ type: 'delete', key: appliedKey });
    }
    if (trackPending) {
      mutations.push({ type: 'set', key: pendingKey, value: appliedMarker });
    }

    if (this.#kv.atomic) {
      const active = token ? await this.#kv.get<ActiveClaim>(activeKey) : null;
      if (token && active?.value.token !== token) throw new Error('Worker idempotency claim lost');
      let result: AtomicResult;
      try {
        result = await this.#kv.atomic(
          token ? [{ key: activeKey, versionstamp: active!.versionstamp }] : [],
          mutations,
        );
      } catch (error) {
        if (
          (ttlMs > 0 || trackPending) &&
          await this.#isCommittedApplied(appliedKey, pendingKey, token)
        ) {
          return;
        }
        throw error;
      }
      if (!result.ok) throw new Error('Worker idempotency claim lost');
      return;
    }

    if (token && (await this.#kv.get<ActiveClaim>(activeKey))?.value.token !== token) {
      throw new Error('Worker idempotency claim lost');
    }
    if (trackPending) {
      await this.#kv.set(pendingKey, appliedMarker);
    }
    await this.#kv.delete(activeKey);
    if (ttlMs > 0) {
      try {
        await this.#kv.set(appliedKey, appliedMarker, { expireIn: ttlMs });
      } catch (error) {
        if (await this.#isCommittedApplied(appliedKey, pendingKey, token)) return;
        throw error;
      }
    } else {
      await this.#kv.delete(appliedKey);
    }
  }

  /** Clear the no-TTL pending-completion guard once the linked execution row commits. */
  async clearPendingCompletion(key: string, executionId?: string): Promise<void> {
    const pendingKey = this.#pendingCompleteKey(key);
    const existing = await this.#kv.get<AppliedMarker>(pendingKey);
    if (!existing) return;
    if (executionId !== undefined && existing.value.executionId !== executionId) return;
    if (this.#kv.atomic) {
      await this.#kv.atomic(
        [{ key: pendingKey, versionstamp: existing.versionstamp }],
        [{ type: 'delete', key: pendingKey }],
      );
    } else {
      await this.#kv.delete(pendingKey);
    }
  }

  /** Read-only check for existing durable settlement without acquiring a new active claim. */
  async inspect(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim | null> {
    const resolved = await resolveWorkerIdempotencyKey(input);
    const [pending, applied, quarantined] = await Promise.all([
      this.#kv.get<AppliedMarker>(this.#pendingCompleteKey(resolved.key)),
      this.#kv.get<AppliedMarker>(this.#appliedKey(resolved.key)),
      this.#kv.get<WorkerIdempotencyQuarantineRecord>(this.#quarantinedKey(resolved.key)),
    ]);
    if (pending) return toAlreadyAppliedClaim(resolved, pending.value);
    if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
    if (quarantined) return toQuarantinedClaim(resolved, quarantined.value);
    return null;
  }

  /**
   * Durably record a quarantine entry when post-effect `markApplied` could not be confirmed.
   * Checks for an already-committed applied or pending marker first and stores quarantine without TTL.
   */
  async quarantine(
    record: WorkerIdempotencyQuarantineRecord,
  ): Promise<WorkerIdempotencyQuarantineResult> {
    const activeKey = this.#activeKey(record.key);
    const appliedKey = this.#appliedKey(record.key);
    const pendingKey = this.#pendingCompleteKey(record.key);
    const quarantinedKey = this.#quarantinedKey(record.key);

    if (this.#kv.atomic) {
      for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
        const [active, pending, applied, existing] = await Promise.all([
          this.#kv.get<ActiveClaim>(activeKey),
          this.#kv.get<AppliedMarker>(pendingKey),
          this.#kv.get<AppliedMarker>(appliedKey),
          this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
        ]);
        if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
        if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
        if (existing) return { status: 'quarantined', record: existing.value };

        const checks: AtomicCheck[] = [
          { key: pendingKey, versionstamp: null },
          { key: appliedKey, versionstamp: null },
          { key: quarantinedKey, versionstamp: null },
        ];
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
          const verified = await this.#verifyQuarantineAfterError(
            appliedKey,
            pendingKey,
            quarantinedKey,
          );
          if (verified) return verified;
          throw error;
        }
        if (result.ok) return { status: 'quarantined', record };
      }
      const settled = await this.#verifyQuarantineAfterError(
        appliedKey,
        pendingKey,
        quarantinedKey,
      );
      if (settled) return settled;
      throw new Error('Worker idempotency quarantine conflict');
    }

    const [pending, applied, existing] = await Promise.all([
      this.#kv.get<AppliedMarker>(pendingKey),
      this.#kv.get<AppliedMarker>(appliedKey),
      this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
    ]);
    if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
    if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
    if (existing) return { status: 'quarantined', record: existing.value };
    try {
      await this.#kv.set(quarantinedKey, record);
    } catch (error) {
      const verified = await this.#verifyQuarantineAfterError(
        appliedKey,
        pendingKey,
        quarantinedKey,
      );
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
    const pendingKey = this.#pendingCompleteKey(resolved.key);
    const appliedKey = this.#appliedKey(resolved.key);
    const quarantinedKey = this.#quarantinedKey(resolved.key);
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      const [active, pending, applied, quarantined] = await Promise.all([
        this.#kv.get<ActiveClaim>(activeKey),
        this.#kv.get<AppliedMarker>(pendingKey),
        this.#kv.get<AppliedMarker>(appliedKey),
        this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
      ]);
      if (pending) return toAlreadyAppliedClaim(resolved, pending.value);
      if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
      if (quarantined) return toQuarantinedClaim(resolved, quarantined.value);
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
          { key: pendingKey, versionstamp: null },
          { key: appliedKey, versionstamp: null },
          { key: quarantinedKey, versionstamp: null },
        ],
        [{ type: 'set', key: activeKey, value: marker, expireIn: this.#activeTtlMs }],
      );
      if (result.ok) {
        return { ...resolved, claimed: true, alreadyApplied: false, token: marker.token };
      }
    }
    const [pending, applied, quarantined] = await Promise.all([
      this.#kv.get<AppliedMarker>(pendingKey),
      this.#kv.get<AppliedMarker>(appliedKey),
      this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
    ]);
    if (pending) return toAlreadyAppliedClaim(resolved, pending.value);
    if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
    if (quarantined) return toQuarantinedClaim(resolved, quarantined.value);
    return { ...resolved, claimed: false, alreadyApplied: false };
  }

  async #sequentialClaim(
    resolved: WorkerResolvedIdempotencyKey,
    input: WorkerIdempotencyInput,
  ): Promise<WorkerIdempotencyClaim> {
    const activeKey = this.#activeKey(resolved.key);
    const pendingKey = this.#pendingCompleteKey(resolved.key);
    const appliedKey = this.#appliedKey(resolved.key);
    const quarantinedKey = this.#quarantinedKey(resolved.key);
    const [pending, applied, quarantined] = await Promise.all([
      this.#kv.get<AppliedMarker>(pendingKey),
      this.#kv.get<AppliedMarker>(appliedKey),
      this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
    ]);
    if (pending) return toAlreadyAppliedClaim(resolved, pending.value);
    if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
    if (quarantined) return toQuarantinedClaim(resolved, quarantined.value);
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

  /** Read-only verification after an ambiguous write failure; preserves original error on read fault. */
  async #isCommittedApplied(
    appliedKey: KvKey,
    pendingKey: KvKey,
    token?: string,
  ): Promise<boolean> {
    try {
      const [pending, applied] = await Promise.all([
        this.#kv.get<AppliedMarker>(pendingKey),
        this.#kv.get<AppliedMarker>(appliedKey),
      ]);
      const match = (entry: { value: AppliedMarker } | null): boolean =>
        entry !== null && (token === undefined || entry.value.token === token);
      return match(pending) || match(applied);
    } catch {
      return false;
    }
  }

  async #verifyQuarantineAfterError(
    appliedKey: KvKey,
    pendingKey: KvKey,
    quarantinedKey: KvKey,
  ): Promise<WorkerIdempotencyQuarantineResult | null> {
    try {
      const [pending, applied, quarantined] = await Promise.all([
        this.#kv.get<AppliedMarker>(pendingKey),
        this.#kv.get<AppliedMarker>(appliedKey),
        this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
      ]);
      if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
      if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
      if (quarantined) return { status: 'quarantined', record: quarantined.value };
      return null;
    } catch {
      return null;
    }
  }
}
