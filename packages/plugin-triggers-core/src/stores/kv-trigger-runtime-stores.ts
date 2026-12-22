import { remainingRetention } from './trigger-kv-retention.ts';
import { getKv } from '@netscript/kv';
import type { AtomicMutation, KvKey, KvStore } from '@netscript/kv';
import {
  DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS,
  type TriggerEvent,
  type TriggerEventId,
  type TriggerEventStatus,
  type TriggerIdempotencyTerminalStatus,
} from '../domain/mod.ts';
import type {
  TriggerDlqEntry,
  TriggerDlqListOptions,
  TriggerDlqPort,
  TriggerEventListOptions,
  TriggerEventStorePort,
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '../ports/mod.ts';

const DEFAULT_ACTIVE_CLAIM_TTL_MS = DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS;
const DEFAULT_TRIGGER_KV_PREFIX = ['triggers'] as const satisfies KvKey;
const TRIGGER_KV_PATH_ENV = 'NETSCRIPT_TRIGGER_KV_PATH';

/** Shared options for KV-backed trigger runtime stores. */
export type TriggerRuntimeKvStoreOptions = Readonly<{
  kv: KvStore;
  prefix?: KvKey;
  now?: () => Date;
  /** Terminal event and DLQ retention, in days; defaults to seven days. */
  kvRetentionDays?: number | ((triggerId: string) => number);
}>;

/** Open the shared KV adapter used by production trigger runtime stores. */
export function openTriggerRuntimeKv(): Promise<KvStore> {
  return getKv({ path: Deno.env.get(TRIGGER_KV_PATH_ENV) });
}

/** KV-backed trigger event store for ack-then-process ingress durability. */
export class KvTriggerEventStore implements TriggerEventStorePort {
  readonly #kv: KvStore;
  readonly #prefix: KvKey;
  readonly #now: () => Date;
  readonly #retention: number | ((triggerId: string) => number);

  /** Create an event store over the supplied KV adapter. */
  constructor(options: TriggerRuntimeKvStoreOptions) {
    this.#kv = options.kv;
    this.#prefix = options.prefix ?? DEFAULT_TRIGGER_KV_PREFIX;
    this.#now = options.now ?? (() => new Date());
    this.#retention = options.kvRetentionDays ?? 7;
  }

  /** Persist or replace a trigger event. */
  async save(event: TriggerEvent): Promise<void> {
    const expireIn = ['completed', 'failed', 'dlq'].includes(event.status)
      ? remainingRetention(this.#retention, event.triggerId, event.updatedAt, this.#now())
      : undefined;
    const keys = [this.#eventKey(event.id), this.#triggerEventKey(event.triggerId, event.id)];
    const mutations: AtomicMutation[] = expireIn !== undefined && expireIn <= 0
      ? keys.map((key) => ({ type: 'delete', key }))
      : [
        { type: 'set', key: keys[0]!, value: event, expireIn },
        { type: 'set', key: keys[1]!, value: event.id, expireIn },
      ];
    await requireAtomic(this.#kv)([], mutations);
  }

  /** Load a trigger event by id. */
  async load(eventId: TriggerEventId): Promise<TriggerEvent | undefined> {
    const entry = await this.#kv.get<TriggerEvent>(this.#eventKey(eventId));
    return entry?.value ?? undefined;
  }

  /** Update a trigger event status and optional metadata. */
  async updateStatus(
    eventId: TriggerEventId,
    status: TriggerEventStatus,
    metadata?: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    const event = await this.load(eventId);
    if (event === undefined) {
      return;
    }
    await this.save({
      ...event,
      status,
      updatedAt: this.#now().toISOString(),
      metadata: metadata ?? event.metadata,
    });
  }

  /** List trigger events matching the supplied filter. */
  async list(options: TriggerEventListOptions = {}): Promise<readonly TriggerEvent[]> {
    const events: TriggerEvent[] = [];
    for await (const entry of this.#kv.list<TriggerEvent>({ prefix: this.#eventsPrefix() })) {
      if (matchesEvent(entry.value, options)) {
        events.push(entry.value);
      }
      if (options.limit !== undefined && events.length >= options.limit) {
        break;
      }
    }
    return events;
  }

  #eventsPrefix(): KvKey {
    return [...this.#prefix, 'events'];
  }

  #eventKey(eventId: TriggerEventId): KvKey {
    return [...this.#eventsPrefix(), eventId];
  }

  #triggerEventKey(triggerId: string, eventId: TriggerEventId): KvKey {
    return [...this.#prefix, 'by-trigger', triggerId, eventId];
  }
}

type ActiveClaimRecord = Readonly<{
  claimedAt: string;
  expiresAt?: number;
  token?: string;
}>;

type CompletedClaimRecord = Readonly<{
  completedAt: string;
  expiresAt?: number;
  terminalStatus?: TriggerIdempotencyTerminalStatus;
}>;

/** KV-backed three-tier idempotency store with renewable active leases. */
export class KvTriggerIdempotencyStore implements TriggerIdempotencyPort {
  readonly #kv: KvStore;
  readonly #prefix: KvKey;
  readonly #now: () => Date;
  readonly #activeTtlMs: number;
  readonly #ownedTokens = new Map<string, string>();

  /** Active claim lease TTL in milliseconds. */
  readonly activeClaimTtlMs: number;

  /** Create an idempotency store over the supplied KV adapter. */
  constructor(
    options: TriggerRuntimeKvStoreOptions & Readonly<{ activeTtlMs?: number }>,
  ) {
    this.#kv = options.kv;
    this.#prefix = options.prefix ?? DEFAULT_TRIGGER_KV_PREFIX;
    this.#now = options.now ?? (() => new Date());
    this.#activeTtlMs = options.activeTtlMs ?? DEFAULT_ACTIVE_CLAIM_TTL_MS;
    this.activeClaimTtlMs = this.#activeTtlMs;
  }

  /** Resolve and claim an idempotency key for a trigger event. */
  async resolveKey(input: TriggerIdempotencyKeyInput): Promise<TriggerIdempotencyClaim> {
    const resolved = await resolveKey(input);
    const activeKey = this.#activeKey(resolved.key);
    const completedKey = this.#completedKey(resolved.key);
    const now = this.#now();
    const nowMs = now.getTime();

    const completedEntry = await this.#kv.get<CompletedClaimRecord>(completedKey);
    if (isLiveRecord(completedEntry?.value, nowMs)) {
      return {
        ...resolved,
        claimed: false,
        alreadyCompleted: true,
        terminalStatus: completedEntry?.value.terminalStatus ?? 'completed',
      };
    }

    const activeEntry = await this.#kv.get<ActiveClaimRecord>(activeKey);
    if (isLiveRecord(activeEntry?.value, nowMs)) {
      return { ...resolved, claimed: false, alreadyCompleted: false };
    }

    const token = crypto.randomUUID();
    const result = await requireAtomic(this.#kv)(
      [
        { key: activeKey, versionstamp: activeEntry?.versionstamp ?? null },
        { key: completedKey, versionstamp: completedEntry?.versionstamp ?? null },
      ],
      [{
        type: 'set',
        key: activeKey,
        value: {
          claimedAt: now.toISOString(),
          expiresAt: nowMs + this.#activeTtlMs,
          token,
        } satisfies ActiveClaimRecord,
        expireIn: this.#activeTtlMs,
      }],
    );
    if (result.ok) {
      this.#ownedTokens.set(resolved.key, token);
      return { ...resolved, claimed: true };
    }
    const racedCompleted = await this.#kv.get<CompletedClaimRecord>(completedKey);
    const alreadyCompleted = isLiveRecord(racedCompleted?.value, this.#now().getTime());
    return alreadyCompleted
      ? {
        ...resolved,
        claimed: false,
        alreadyCompleted: true,
        terminalStatus: racedCompleted?.value.terminalStatus ?? 'completed',
      }
      : { ...resolved, claimed: false, alreadyCompleted: false };
  }

  /** Extend an owned active claim lease while the handler is running. */
  async renew(key: string): Promise<boolean> {
    const token = this.#ownedTokens.get(key);
    const activeKey = this.#activeKey(key);
    const activeEntry = await this.#kv.get<ActiveClaimRecord>(activeKey);
    if (!activeEntry?.value) {
      this.#ownedTokens.delete(key);
      return false;
    }
    if (activeEntry.value.token !== undefined && activeEntry.value.token !== token) {
      this.#ownedTokens.delete(key);
      return false;
    }
    const nowMs = this.#now().getTime();
    const result = await requireAtomic(this.#kv)(
      [{ key: activeKey, versionstamp: activeEntry.versionstamp ?? null }],
      [{
        type: 'set',
        key: activeKey,
        value: {
          ...activeEntry.value,
          expiresAt: nowMs + this.#activeTtlMs,
        } satisfies ActiveClaimRecord,
        expireIn: this.#activeTtlMs,
      }],
    );
    return result.ok;
  }

  /** Mark an owned idempotency key as settled for the supplied TTL without clobbering a newer lease. */
  async markCompleted(
    key: string,
    ttlMs: number,
    terminalStatus: TriggerIdempotencyTerminalStatus = 'completed',
  ): Promise<void> {
    const token = this.#ownedTokens.get(key);
    this.#ownedTokens.delete(key);
    const activeKey = this.#activeKey(key);
    const activeEntry = await this.#kv.get<ActiveClaimRecord>(activeKey);
    if (
      activeEntry?.value && activeEntry.value.token !== undefined &&
      activeEntry.value.token !== token
    ) {
      return;
    }
    const now = this.#now();
    const nowMs = now.getTime();
    const mutations: AtomicMutation[] = [{ type: 'delete', key: activeKey }];
    mutations.push(
      ttlMs > 0
        ? {
          type: 'set',
          key: this.#completedKey(key),
          value: {
            completedAt: now.toISOString(),
            expiresAt: nowMs + ttlMs,
            terminalStatus,
          } satisfies CompletedClaimRecord,
          expireIn: ttlMs,
        }
        : { type: 'delete', key: this.#completedKey(key) },
    );
    await requireAtomic(this.#kv)(
      [{ key: activeKey, versionstamp: activeEntry?.versionstamp ?? null }],
      mutations,
    );
  }

  /** Release an owned active idempotency claim without disturbing a newer lease holder. */
  async release(key: string): Promise<void> {
    const token = this.#ownedTokens.get(key);
    this.#ownedTokens.delete(key);
    const activeKey = this.#activeKey(key);
    const activeEntry = await this.#kv.get<ActiveClaimRecord>(activeKey);
    if (!activeEntry?.value) {
      return;
    }
    if (activeEntry.value.token !== undefined && activeEntry.value.token !== token) {
      return;
    }
    await requireAtomic(this.#kv)(
      [{ key: activeKey, versionstamp: activeEntry.versionstamp ?? null }],
      [{ type: 'delete', key: activeKey }],
    );
  }

  #idempotencyPrefix(): KvKey {
    return [...this.#prefix, 'idempotency'];
  }

  #activeKey(key: string): KvKey {
    return [...this.#idempotencyPrefix(), 'active', key];
  }

  #completedKey(key: string): KvKey {
    return [...this.#idempotencyPrefix(), 'completed', key];
  }
}

/** KV-backed trigger DLQ for exhausted events. */
export class KvTriggerDlqStore implements TriggerDlqPort {
  readonly #kv: KvStore;
  readonly #prefix: KvKey;
  readonly #now: () => Date;
  readonly #retention: number | ((triggerId: string) => number);

  /** Create a DLQ store over the supplied KV adapter. */
  constructor(options: TriggerRuntimeKvStoreOptions) {
    this.#kv = options.kv;
    this.#prefix = options.prefix ?? DEFAULT_TRIGGER_KV_PREFIX;
    this.#now = options.now ?? (() => new Date());
    this.#retention = options.kvRetentionDays ?? 7;
  }

  /** Enqueue a failed trigger event into the DLQ. */
  async enqueue(entry: TriggerDlqEntry): Promise<void> {
    const expireIn = remainingRetention(
      this.#retention,
      entry.triggerId,
      entry.failedAt,
      this.#now(),
    );
    const keys = [this.#entryKey(entry.id), this.#triggerEntryKey(entry.triggerId, entry.id)];
    const mutations: AtomicMutation[] = expireIn <= 0
      ? keys.map((key) => ({ type: 'delete', key }))
      : [
        { type: 'set', key: keys[0]!, value: entry, expireIn },
        { type: 'set', key: keys[1]!, value: entry.id, expireIn },
      ];
    await requireAtomic(this.#kv)([], mutations);
  }

  /** List DLQ entries matching the supplied filter. */
  async list(options: TriggerDlqListOptions = {}): Promise<readonly TriggerDlqEntry[]> {
    const entries: TriggerDlqEntry[] = [];
    for await (const entry of this.#kv.list<TriggerDlqEntry>({ prefix: this.#entriesPrefix() })) {
      if (matchesDlqEntry(entry.value, options)) {
        entries.push(entry.value);
      }
    }
    return entries;
  }

  /** Remove a DLQ entry after replay has been accepted. */
  async replay(eventId: TriggerEventId): Promise<void> {
    const entry = await this.#kv.get<TriggerDlqEntry>(this.#entryKey(eventId));
    const mutations: AtomicMutation[] = [{ type: 'delete', key: this.#entryKey(eventId) }];
    if (entry?.value !== undefined) {
      mutations.push({
        type: 'delete',
        key: this.#triggerEntryKey(entry.value.triggerId, eventId),
      });
    }
    await requireAtomic(this.#kv)([], mutations);
  }

  #entriesPrefix(): KvKey {
    return [...this.#prefix, 'dlq', 'entries'];
  }

  #entryKey(eventId: TriggerEventId): KvKey {
    return [...this.#entriesPrefix(), eventId];
  }

  #triggerEntryKey(triggerId: string, eventId: TriggerEventId): KvKey {
    return [...this.#prefix, 'dlq', 'by-trigger', triggerId, eventId];
  }
}

function isLiveRecord(
  record: Readonly<{ expiresAt?: number }> | undefined,
  nowMs: number,
): boolean {
  if (record === undefined) return false;
  return record.expiresAt === undefined || record.expiresAt > nowMs;
}

function requireAtomic(kv: KvStore): NonNullable<KvStore['atomic']> {
  if (!kv.atomic) {
    throw new Error('Trigger KV runtime store requires atomic compare-and-swap support.');
  }
  const atomic = kv.atomic.bind(kv);
  return async (checks, mutations) => {
    for (let attempt = 1;; attempt += 1) {
      try {
        return await atomic(checks, mutations);
      } catch (error) {
        const isLocked = error instanceof Error &&
          error.message.toLowerCase().includes('database is locked');
        if (!isLocked || attempt >= 5) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 10));
      }
    }
  };
}

function matchesEvent(event: TriggerEvent, options: TriggerEventListOptions): boolean {
  return (options.triggerId === undefined || event.triggerId === options.triggerId) &&
    (options.status === undefined || event.status === options.status);
}

function matchesDlqEntry(entry: TriggerDlqEntry, options: TriggerDlqListOptions): boolean {
  return (options.triggerId === undefined || entry.triggerId === options.triggerId) &&
    (options.since === undefined || new Date(entry.failedAt).getTime() >= options.since.getTime());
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
