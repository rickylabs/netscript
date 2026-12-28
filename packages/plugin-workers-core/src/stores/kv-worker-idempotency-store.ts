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
  type SettledReceiptRecord,
  toAlreadyAppliedClaim,
  toQuarantinedClaim,
  toReceiptSettledClaim,
} from './kv-worker-idempotency-markers.ts';
import { type QuarantineKeys, writeQuarantine } from './kv-worker-idempotency-quarantine.ts';
import {
  acceptKeyedTrigger,
  createTriggerReceipt,
  type WorkerTriggerReceipt,
} from './kv-worker-trigger-acceptance.ts';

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
const DEFAULT_RECEIPT_TTL_MS = 7 * 24 * 60 * 60_000;
const ACTIVE_TTL_ENV = 'NETSCRIPT_WORKERS_IDEMPOTENCY_ACTIVE_TTL_MS';
const APPLIED_TTL_ENV = 'NETSCRIPT_WORKERS_IDEMPOTENCY_APPLIED_TTL_MS';
const RECEIPT_TTL_ENV = 'NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS';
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
  /**
   * Compare-and-swap commit. Required: claims, settlement, quarantine and recovery clears must each
   * be all-or-nothing. The Deno KV, Redis and Memory adapters from `@netscript/kv` provide it.
   */
  atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult>;
  /** Optional prefix scan used to list quarantined deliveries for operators. */
  list?<T = unknown>(selector: { prefix: KvKey; limit?: number }): AsyncIterable<KvEntry<T>>;
}

/** Options for creating the worker KV idempotency store. */
export type KvWorkerIdempotencyStoreOptions = Readonly<{
  /** Shared durable KV handle used by the worker runtime. */
  kv: WorkerIdempotencyKvStore;
  /**
   * Key prefix used for all worker idempotency entries. Every part must be a string without `:`,
   * so the prefix addresses the same keys in every KV adapter. The store keeps its own copy.
   */
  prefix?: KvKey;
  /** Active claim TTL in milliseconds. */
  activeTtlMs?: number;
  /** Applied marker TTL in milliseconds. */
  appliedTtlMs?: number;
  /**
   * Retention in milliseconds for settled-receipt records, which prove that one queue message's
   * effect was settled while that message was not in hand. Defaults to seven days and never drops
   * below the applied or active TTL. Zero selects the default; a negative or non-finite value
   * throws, as for the environment variable. Fractional values round up to whole milliseconds.
   * Receipts of keyed triggers are kept for the same time, counted from the end of their delay.
   */
  receiptTtlMs?: number;
  /** Clock used for marker metadata. */
  now?: () => Date;
}>;

/** Durable KV-backed applied-keys and quarantine store for worker jobs and tasks. */
export class KvWorkerIdempotencyStore implements WorkerIdempotencyPort {
  readonly #kv: WorkerIdempotencyKvStore;
  readonly #prefix: readonly string[];
  readonly #activeTtlMs: number;
  readonly #appliedTtlMs: number;
  readonly #receiptTtlMs: number;
  readonly #now: () => Date;
  /** Shared by every store over the same KV handle and prefix; see `WorkerIdempotencyPort`. */
  readonly recoveryScope: object;

  /** Create a store over the shared workers KV handle. */
  constructor(options: KvWorkerIdempotencyStoreOptions) {
    assertDurableKv(options.kv);
    this.#kv = options.kv;
    this.#prefix = supportedPrefix(options.prefix ?? DEFAULT_PREFIX);
    this.recoveryScope = sharedRecoveryScope(options.kv, this.#prefix);
    // KV expiries are whole milliseconds within a range every adapter accepts. Redis runs the rest
    // of a transaction when one command rejects its expiry, so each effective TTL is validated and
    // normalized here, before any mutation can depend on it.
    this.#activeTtlMs = expiryMs(
      'activeTtlMs',
      options.activeTtlMs ?? readTtlEnv(ACTIVE_TTL_ENV) ?? DEFAULT_ACTIVE_TTL_MS,
    );
    this.#appliedTtlMs = expiryMs(
      'appliedTtlMs',
      options.appliedTtlMs ?? readTtlEnv(APPLIED_TTL_ENV) ?? DEFAULT_APPLIED_TTL_MS,
    );
    const receiptTtlMs = expiryMs(
      'receiptTtlMs',
      options.receiptTtlMs ?? readTtlEnv(RECEIPT_TTL_ENV) ?? 0,
    );
    this.#receiptTtlMs = Math.max(
      receiptTtlMs > 0 ? receiptTtlMs : DEFAULT_RECEIPT_TTL_MS,
      this.#appliedTtlMs,
      this.#activeTtlMs,
    );
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * Accept a trigger, put its message in the queue and return the receipt.
   *
   * Without `idempotencyKey` every call is a new run. With it, the same target and payload get the
   * first receipt again, and `enqueue` runs only while it is unknown whether the message reached the
   * queue. Returns `null`, without calling `enqueue`, when the key already belongs to another
   * payload. A rejected `enqueue` rejects this call; the next call with the key tries again with the
   * same receipt.
   */
  async acceptTrigger(
    input: WorkerIdempotencyInput,
    enqueue: (receipt: WorkerTriggerReceipt) => Promise<void>,
    options: Readonly<{ delayMs?: number }> = {},
  ): Promise<WorkerTriggerReceipt | null> {
    if (!input.idempotencyKey) {
      const receipt = createTriggerReceipt(this.#now);
      await enqueue(receipt);
      return receipt;
    }
    const resolved = await resolveWorkerIdempotencyKey(input);
    return await acceptKeyedTrigger(
      {
        kv: this.#kv,
        key: [...this.#prefix, 'accepted', resolved.key],
        expireIn: Math.min(this.#receiptTtlMs + (options.delayMs ?? 0), MAX_EXPIRY_MS),
        now: this.#now,
        findKnownExecution: async () => {
          const settled = await this.#readSettledState(resolved, undefined);
          return settled?.pendingCompletionOnly
            ? undefined
            : settled?.appliedExecutionId ?? settled?.quarantine?.executionId;
        },
      },
      input,
      enqueue,
    );
  }

  /** Claim the resolved applied key for a single delivery. */
  async claim(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim> {
    return await this.#atomicClaim(await resolveWorkerIdempotencyKey(input), input);
  }

  /** Mark a claimed key as applied for the configured or supplied TTL, linking execution metadata. */
  async markApplied(
    key: string,
    ttl: number = this.#appliedTtlMs,
    token?: string,
    metadata?: WorkerIdempotencyAppliedMetadata,
  ): Promise<void> {
    // Validate before choosing the zero-TTL branch: a negative or NaN TTL must never delete state.
    const ttlMs = expiryMs('markApplied ttlMs', ttl);
    const activeKey = this.#activeKey(key);
    const appliedKey = this.#appliedKey(key);
    const pendingKey = this.#pendingCompleteKey(key);
    const trackPending = Boolean(metadata?.executionId);
    const active = (token || trackPending) ? await this.#kv.get<ActiveClaim>(activeKey) : null;
    if (token && active?.value.token !== token) throw new Error('Worker idempotency claim lost');
    const appliedMarker = buildAppliedMarker(
      this.#now().toISOString(),
      token,
      metadata,
      active?.value.messageId,
    );
    const mutations: AtomicMutation[] = [{ type: 'delete', key: activeKey }];
    if (ttlMs > 0) {
      mutations.push({ type: 'set', key: appliedKey, value: appliedMarker, expireIn: ttlMs });
    } else {
      mutations.push({ type: 'delete', key: appliedKey });
    }
    if (trackPending) {
      mutations.push({ type: 'set', key: pendingKey, value: appliedMarker });
    }

    let result: AtomicResult;
    try {
      result = await this.#kv.atomic(
        token ? [{ key: activeKey, versionstamp: active!.versionstamp }] : [],
        mutations,
      );
    } catch (error) {
      if (
        (ttlMs > 0 || trackPending) &&
        await this.#isCommittedApplied(appliedKey, pendingKey, token, metadata?.executionId)
      ) {
        return;
      }
      throw error;
    }
    if (!result.ok) throw new Error('Worker idempotency claim lost');
  }

  /**
   * Clear the no-TTL pending-completion guard once the linked execution row commits. With
   * `recordSettledReceipt`, atomically store a settled-receipt record for the message that applied
   * the effect: the guard's, else a live applied marker's for the same execution, else
   * `settledMessageId`. Only the guard is version-checked; the receipt is idempotent proof, so a
   * marker that expires meanwhile never cancels it.
   */
  async clearPendingCompletion(
    key: string,
    executionId?: string,
    options?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
  ): Promise<void> {
    const pendingKey = this.#pendingCompleteKey(key);
    const existing = await this.#kv.get<AppliedMarker>(pendingKey);
    const recording = options?.recordSettledReceipt === true;
    const found = existing ??
      (recording ? await this.#kv.get<AppliedMarker>(this.#appliedKey(key)) : null);
    const marker = found && (executionId === undefined || found.value.executionId === executionId)
      ? found
      : null;
    // A guard for another execution belongs to another delivery; leave it alone.
    if (existing && !marker) return;
    const owner = recording ? marker?.value.messageId ?? options?.settledMessageId : undefined;
    const settledExecutionId = marker?.value.executionId ?? executionId;
    const receipt: SettledReceiptRecord | undefined = owner
      ? {
        key,
        messageId: owner,
        ...(settledExecutionId ? { executionId: settledExecutionId } : {}),
        settledAt: this.#now().toISOString(),
      }
      : undefined;
    if (!existing && !receipt) return;
    const mutations: AtomicMutation[] = existing ? [{ type: 'delete', key: pendingKey }] : [];
    if (receipt) {
      mutations.push({
        type: 'set',
        key: this.#settledReceiptKey(key, receipt.messageId),
        value: receipt,
        expireIn: this.#receiptTtlMs,
      });
    }
    const checks = existing ? [{ key: pendingKey, versionstamp: existing.versionstamp }] : [];
    await this.#kv.atomic(checks, mutations);
  }

  /** Read-only check for existing durable settlement without acquiring a new active claim. */
  async inspect(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim | null> {
    const resolved = await resolveWorkerIdempotencyKey(input);
    return await this.#readSettledState(resolved, input.messageId);
  }

  /**
   * Durably record a quarantine entry when post-effect `markApplied` could not be confirmed.
   * Checks for an already-committed applied or pending marker first and stores quarantine without TTL.
   */
  quarantine(
    record: WorkerIdempotencyQuarantineRecord,
  ): Promise<WorkerIdempotencyQuarantineResult> {
    return writeQuarantine(
      this.#kv,
      this.#quarantineKeys(record.key, record.messageId),
      record,
      CLAIM_ATTEMPTS,
    );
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
    await this.#kv.atomic(
      [{ key: activeKey, versionstamp: active.versionstamp }],
      [{ type: 'delete', key: activeKey }],
    );
  }

  async #atomicClaim(
    resolved: WorkerResolvedIdempotencyKey,
    input: WorkerIdempotencyInput,
  ): Promise<WorkerIdempotencyClaim> {
    const activeKey = this.#activeKey(resolved.key);
    const pendingKey = this.#pendingCompleteKey(resolved.key);
    const appliedKey = this.#appliedKey(resolved.key);
    const quarantinedKey = this.#quarantinedKey(resolved.key);
    const receiptKey = input.messageId
      ? this.#settledReceiptKey(resolved.key, input.messageId)
      : undefined;
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      const [active, pending, applied, quarantined, receipt] = await Promise.all([
        this.#kv.get<ActiveClaim>(activeKey),
        this.#kv.get<AppliedMarker>(pendingKey),
        this.#kv.get<AppliedMarker>(appliedKey),
        this.#kv.get<WorkerIdempotencyQuarantineRecord>(quarantinedKey),
        this.#readSettledReceipt(resolved.key, input.messageId),
      ]);
      // A settled-receipt record is proof for this exact message and outranks key-level state.
      if (receipt) return toReceiptSettledClaim(resolved, receipt.value);
      if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
      if (pending) return toAlreadyAppliedClaim(resolved, pending.value, true);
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
      const checks: AtomicCheck[] = [
        { key: activeKey, versionstamp: active?.versionstamp ?? null },
        { key: pendingKey, versionstamp: null },
        { key: appliedKey, versionstamp: null },
        { key: quarantinedKey, versionstamp: null },
      ];
      if (receiptKey) checks.push({ key: receiptKey, versionstamp: null });
      const result = await this.#kv.atomic(
        checks,
        [{ type: 'set', key: activeKey, value: marker, expireIn: this.#activeTtlMs }],
      );
      if (result.ok) {
        return { ...resolved, claimed: true, alreadyApplied: false, token: marker.token };
      }
    }
    return (await this.#readSettledState(resolved, input.messageId)) ??
      { ...resolved, claimed: false, alreadyApplied: false };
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

  /**
   * Both components share one JSON-encoded key part: Redis joins key parts with `:`, so two parts
   * would let `('a', 'b:c')` and `('a:b', 'c')` address the same record.
   */
  #settledReceiptKey(key: string, messageId: string): KvKey {
    return [...this.#prefix, 'settled-receipt', JSON.stringify([key, messageId])];
  }

  /**
   * Non-claim response for existing settlement, or `null`, for reads not fenced by a claim CAS
   * (`inspect()` and the claim's read-only fallback). The settled-receipt record is read after the
   * key-level markers: a recovery clear commits that record with the guard delete, so a guard
   * already gone when read guarantees its record is visible to the later read.
   */
  async #readSettledState(
    resolved: WorkerResolvedIdempotencyKey,
    messageId: string | undefined,
  ): Promise<WorkerIdempotencyClaim | null> {
    const [pending, applied, quarantined] = await Promise.all([
      this.#kv.get<AppliedMarker>(this.#pendingCompleteKey(resolved.key)),
      this.#kv.get<AppliedMarker>(this.#appliedKey(resolved.key)),
      this.#kv.get<WorkerIdempotencyQuarantineRecord>(this.#quarantinedKey(resolved.key)),
    ]);
    const receipt = await this.#readSettledReceipt(resolved.key, messageId);
    if (receipt) return toReceiptSettledClaim(resolved, receipt.value);
    if (applied) return toAlreadyAppliedClaim(resolved, applied.value);
    if (pending) return toAlreadyAppliedClaim(resolved, pending.value, true);
    if (quarantined) return toQuarantinedClaim(resolved, quarantined.value);
    return null;
  }

  #readSettledReceipt(
    key: string,
    messageId: string | undefined,
  ): Promise<KvEntry<SettledReceiptRecord> | null> {
    if (!messageId) return Promise.resolve(null);
    return this.#kv.get<SettledReceiptRecord>(this.#settledReceiptKey(key, messageId));
  }

  #quarantineKeys(key: string, messageId: string | undefined): QuarantineKeys {
    return {
      active: this.#activeKey(key),
      applied: this.#appliedKey(key),
      pending: this.#pendingCompleteKey(key),
      quarantined: this.#quarantinedKey(key),
      ...(messageId ? { settledReceipt: this.#settledReceiptKey(key, messageId) } : {}),
    };
  }

  /** Read-only verification after an ambiguous write failure; preserves original error on read fault. */
  async #isCommittedApplied(
    appliedKey: KvKey,
    pendingKey: KvKey,
    token: string | undefined,
    executionId: string | undefined,
  ): Promise<boolean> {
    try {
      const [pending, applied] = await Promise.all([
        this.#kv.get<AppliedMarker>(pendingKey),
        this.#kv.get<AppliedMarker>(appliedKey),
      ]);
      // A marker proves this commit only by its claim token, or for a tokenless call by the
      // execution it links; another receipt's marker never confirms this write.
      const match = (entry: { value: AppliedMarker } | null): boolean =>
        entry !== null &&
        (token !== undefined
          ? entry.value.token === token
          : executionId !== undefined && entry.value.executionId === executionId);
      return match(pending) || match(applied);
    } catch {
      return false;
    }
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

/** Longest expiry accepted: a safe integer, so `now + expiry` stays exact and within Redis range. */
const MAX_EXPIRY_MS = Number.MAX_SAFE_INTEGER;

/**
 * Validate a millisecond expiry and round it up to whole milliseconds. Throws for negative,
 * non-finite, or out-of-range values so an expiry an adapter would reject never reaches a commit.
 */
function expiryMs(name: string, value: number): number {
  const whole = Math.ceil(value);
  if (!Number.isFinite(value) || value < 0 || whole > MAX_EXPIRY_MS) {
    throw new TypeError(
      `${name} must be a finite millisecond value between 0 and ${MAX_EXPIRY_MS}.`,
    );
  }
  return whole;
}
