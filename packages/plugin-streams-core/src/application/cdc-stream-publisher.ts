/** Exhaustive failure reasons surfaced when durable CDC stream publication fails. */
export type CdcStreamDeliveryFailureReason =
  | 'rejected'
  | 'cancelled'
  | 'delivery-unknown'
  | 'invalid-change'
  | 'invalid-response';

/**
 * Error thrown when publishing a CDC commit to Durable Streams fails or produces a
 * non-`'delivered'` outcome, ensuring PostgreSQL WAL acknowledgement never advances.
 */
export class CdcStreamDeliveryError extends Error {
  /** Machine-readable delivery failure reason. */
  readonly reason: CdcStreamDeliveryFailureReason;
  /** Target stream routing key, when known. */
  readonly streamKey?: string;
  /** Source CDC event identifier, when known. */
  readonly eventId?: string;

  /** Create a `CdcStreamDeliveryError` without embedding sensitive payloads or DSNs. */
  constructor(
    reason: CdcStreamDeliveryFailureReason,
    message: string,
    meta?: Readonly<{ readonly streamKey?: string; readonly eventId?: string }>,
  ) {
    super(message);
    this.name = 'CdcStreamDeliveryError';
    this.reason = reason;
    if (meta?.streamKey !== undefined) this.streamKey = meta.streamKey;
    if (meta?.eventId !== undefined) this.eventId = meta.eventId;
  }
}

/** Structural CDC projection metadata shared with `@netscript/database-drizzle-postgres/realtime`. */
export interface CdcProjectionContract {
  /** Owning NetScript space identifier. */
  readonly space: string;
  /** Projection name within the owning space. */
  readonly name: string;
  /** Deterministic logical replication slot name (`ns_<space>_<name>`). */
  readonly slotName: string;
  /** Logical entity type name for stream collection writes. */
  readonly entityType: string;
  /** Whether streams require fail-closed tenant scoping. */
  readonly tenantScoped: boolean;
  /** Allowlisted column names permitted on projected rows. */
  readonly fields: readonly string[];
}

/** Structural column-pruned CDC row change payload carried inside a `CdcCommitContract`. */
export interface CdcChangePayloadContract {
  /** Projected mutation operation (`'upsert'` or `'delete'`). */
  readonly op: 'upsert' | 'delete';
  /** Logical entity type name targeted on the Durable Stream producer. */
  readonly entityType: string;
  /** Tenant-scoped stream routing key. */
  readonly streamKey: string;
  /** Deterministic scalar or composite primary key text. */
  readonly pk: string;
  /** Column-pruned row payload (`null` on deletes). */
  readonly row: Readonly<Record<string, unknown>> | null;
  /** Column-pruned prior row payload (`null` on inserts). */
  readonly oldRow: Readonly<Record<string, unknown>> | null;
  /** Optional commit LSN (`X/Y`). */
  readonly commitLsn?: string;
  /** Optional transaction end LSN (`X/Y`). */
  readonly endLsn?: string;
  /** Optional deterministic idempotency key. */
  readonly idempotencyKey?: string;
}

/** Structural committed CDC batch matching `@netscript/database/ports/operations` `CdcCommit`. */
export interface CdcCommitContract {
  /** Opaque source checkpoint stable across redelivery. */
  readonly checkpoint: string;
  /** Ordered projected changes committed in one transaction. */
  readonly changes: readonly Readonly<{
    readonly space: string;
    readonly eventId: string;
    readonly payload: unknown;
  }>[];
}

/** Options for creating an ack-gated Durable Streams CDC publisher. */
export interface CdcStreamPublisherOptions {
  /** Validated CDC projection governing slot path prefix and allowed fields. */
  readonly projection: CdcProjectionContract;
  /**
   * Resolve or create a `StreamProducerPort` for the given `(streamKey, streamPath)`.
   * Caller retains producer lifecycle ownership (`close()` / `stop()`).
   */
  readonly resolveProducer: (
    streamKey: string,
    streamPath: string,
  ) =>
    | Readonly<{
      upsert(
        entityType: string,
        value: Record<string, unknown>,
        context?: Readonly<{ readonly correlationId?: string; readonly messageId?: string }>,
      ): Readonly<{
        readonly id: number;
        readonly accepted: boolean;
        readonly completion: Promise<
          Readonly<{
            readonly status: string;
            readonly attempts?: number;
          }>
        >;
      }>;
      delete(
        entityType: string,
        key: string,
        context?: Readonly<{ readonly correlationId?: string; readonly messageId?: string }>,
      ): Readonly<{
        readonly id: number;
        readonly accepted: boolean;
        readonly completion: Promise<
          Readonly<{
            readonly status: string;
            readonly attempts?: number;
          }>
        >;
      }>;
    }>
    | Promise<
      Readonly<{
        upsert(
          entityType: string,
          value: Record<string, unknown>,
          context?: Readonly<{ readonly correlationId?: string; readonly messageId?: string }>,
        ): Readonly<{
          readonly id: number;
          readonly accepted: boolean;
          readonly completion: Promise<
            Readonly<{
              readonly status: string;
              readonly attempts?: number;
            }>
          >;
        }>;
        delete(
          entityType: string,
          key: string,
          context?: Readonly<{ readonly correlationId?: string; readonly messageId?: string }>,
        ): Readonly<{
          readonly id: number;
          readonly accepted: boolean;
          readonly completion: Promise<
            Readonly<{
              readonly status: string;
              readonly attempts?: number;
            }>
          >;
        }>;
      }>
    >;
  /** Optional custom stream path prefix (defaults to `/${projection.slotName}`). */
  readonly streamPathPrefix?: string;
  /** Optional synthetic key field populated with `change.pk` on upsert payloads when needed. */
  readonly primaryKeyField?: string;
}

/** Ack-gated Durable Streams CDC commit publisher. */
export interface CdcStreamPublisher {
  /**
   * Publish every change in `commit` to its resolved Durable Stream producer and await
   * durable `'delivered'` completion on each write. Throws {@link CdcStreamDeliveryError}
   * on any non-`'delivered'` outcome so PostgreSQL WAL never advances before durable append.
   */
  publishCommit(
    commit: CdcCommitContract,
    signal?: AbortSignal,
  ): Promise<Readonly<{ readonly deliveredCount: number; readonly checkpoint: string }>>;
  /**
   * `CdcDurableSink`-compatible adapter returning `{ status: 'delivered' }` strictly after
   * all writes in `commit` durably complete.
   */
  deliver(commit: CdcCommitContract): Promise<Readonly<{ readonly status: 'delivered' }>>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Build the normalized relative Durable Streams path for a CDC projection and stream routing key. */
export function buildCdcStreamPath(
  slotName: string,
  streamKey: string,
  prefix?: string,
): string {
  const safeSlot = slotName.trim();
  if (!safeSlot || !/^[a-z0-9_]{1,63}$/.test(safeSlot)) {
    throw new TypeError('[netscript.streams.cdc] invalid projection slotName');
  }
  const safeKey = streamKey.trim();
  if (!safeKey || safeKey.includes('\0')) {
    throw new CdcStreamDeliveryError('invalid-change', '[netscript.streams.cdc] empty streamKey');
  }
  const base = prefix !== undefined ? prefix.trim() : `/${safeSlot}`;
  if (!base.startsWith('/') || base.includes('..') || base.includes('\0')) {
    throw new TypeError('[netscript.streams.cdc] invalid streamPathPrefix');
  }
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  return `${normalizedBase}/${encodeURIComponent(safeKey)}`;
}

function parseChangePayload(
  raw: unknown,
  eventId: string,
  allowedFields: ReadonlySet<string>,
): CdcChangePayloadContract {
  if (!isPlainRecord(raw)) {
    throw new CdcStreamDeliveryError(
      'invalid-change',
      '[netscript.streams.cdc] change payload must be an object',
      { eventId },
    );
  }
  const op = raw.op;
  const entityType = raw.entityType;
  const streamKey = raw.streamKey;
  const pk = raw.pk;
  if (
    (op !== 'upsert' && op !== 'delete') ||
    typeof entityType !== 'string' || !entityType.trim() ||
    typeof streamKey !== 'string' || !streamKey.trim() || streamKey.includes('\0') ||
    typeof pk !== 'string' || !pk.trim()
  ) {
    throw new CdcStreamDeliveryError(
      'invalid-change',
      '[netscript.streams.cdc] malformed CDC change envelope',
      { eventId },
    );
  }

  let prunedRow: Record<string, unknown> | null = null;
  if (op === 'upsert') {
    if (!isPlainRecord(raw.row)) {
      throw new CdcStreamDeliveryError(
        'invalid-change',
        '[netscript.streams.cdc] upsert change requires an object row',
        { streamKey, eventId },
      );
    }
    prunedRow = {};
    for (const key of Object.keys(raw.row)) {
      if (allowedFields.size === 0 || allowedFields.has(key)) {
        prunedRow[key] = raw.row[key];
      }
    }
  }

  return {
    op,
    entityType,
    streamKey: streamKey.trim(),
    pk: pk.trim(),
    row: prunedRow,
    oldRow: isPlainRecord(raw.oldRow) ? raw.oldRow : null,
  };
}

/**
 * Create an ack-gated Durable Streams CDC publisher reusing the strict receipt checks of
 * `createStreamCommandOutboxSink` (`accepted === true`, positive integer `id`, `Promise`
 * `completion`, and `outcome.status === 'delivered'` with positive integer `attempts`).
 *
 * @param options Projection contract, per-stream producer resolver, and optional key config.
 * @returns Configured {@link CdcStreamPublisher}.
 * @example
 * ```ts
 * import { createCdcStreamPublisher, type CdcStreamPublisherOptions } from '@netscript/plugin-streams-core/cdc';
 * declare const options: CdcStreamPublisherOptions;
 * const publisher = createCdcStreamPublisher(options);
 * ```
 */
export function createCdcStreamPublisher(options: CdcStreamPublisherOptions): CdcStreamPublisher {
  if (!options || typeof options.resolveProducer !== 'function') {
    throw new TypeError(
      '[netscript.streams.cdc] createCdcStreamPublisher requires resolveProducer',
    );
  }
  const slotName = options.projection.slotName;
  const allowedFields = new Set(options.projection.fields);
  // Validate prefix eagerly fail-closed.
  buildCdcStreamPath(slotName, 'probe', options.streamPathPrefix);

  const publishCommit: CdcStreamPublisher['publishCommit'] = async (commit, signal) => {
    signal?.throwIfAborted();
    if (!commit || typeof commit.checkpoint !== 'string' || !Array.isArray(commit.changes)) {
      throw new CdcStreamDeliveryError('invalid-change', '[netscript.streams.cdc] invalid commit');
    }

    let deliveredCount = 0;
    for (const item of commit.changes) {
      signal?.throwIfAborted();
      const change = parseChangePayload(item.payload, item.eventId, allowedFields);
      const streamPath = buildCdcStreamPath(slotName, change.streamKey, options.streamPathPrefix);
      const producer = await options.resolveProducer(change.streamKey, streamPath);
      if (
        !producer || typeof producer.upsert !== 'function' || typeof producer.delete !== 'function'
      ) {
        throw new CdcStreamDeliveryError(
          'invalid-response',
          '[netscript.streams.cdc] resolved producer does not implement upsert/delete',
          { streamKey: change.streamKey, eventId: item.eventId },
        );
      }

      const context = {
        messageId: item.eventId,
        correlationId: commit.checkpoint,
      };
      const receipt = change.op === 'upsert'
        ? producer.upsert(
          change.entityType,
          options.primaryKeyField
            ? { ...(change.row ?? {}), [options.primaryKeyField]: change.pk }
            : { ...(change.row ?? {}) },
          context,
        )
        : producer.delete(change.entityType, change.pk, context);

      if (
        !receipt || typeof receipt.accepted !== 'boolean' || !Number.isSafeInteger(receipt.id) ||
        receipt.id < 1 || !(receipt.completion instanceof Promise)
      ) {
        throw new CdcStreamDeliveryError(
          'invalid-response',
          '[netscript.streams.cdc] producer returned malformed write receipt',
          { streamKey: change.streamKey, eventId: item.eventId },
        );
      }

      const outcome = await receipt.completion;
      signal?.throwIfAborted();

      if (!receipt.accepted) {
        throw new CdcStreamDeliveryError(
          'rejected',
          '[netscript.streams.cdc] producer rejected CDC write locally',
          { streamKey: change.streamKey, eventId: item.eventId },
        );
      }
      if (!outcome || typeof outcome !== 'object') {
        throw new CdcStreamDeliveryError(
          'invalid-response',
          '[netscript.streams.cdc] producer returned malformed write outcome',
          { streamKey: change.streamKey, eventId: item.eventId },
        );
      }
      if (
        outcome.status === 'delivered' && Number.isSafeInteger(outcome.attempts) &&
        (outcome.attempts ?? 0) > 0
      ) {
        deliveredCount += 1;
        continue;
      }
      if (
        outcome.status === 'rejected' || outcome.status === 'cancelled' ||
        outcome.status === 'delivery-unknown'
      ) {
        throw new CdcStreamDeliveryError(
          outcome.status,
          `[netscript.streams.cdc] CDC write did not reach durable delivery (${outcome.status})`,
          { streamKey: change.streamKey, eventId: item.eventId },
        );
      }
      throw new CdcStreamDeliveryError(
        'invalid-response',
        '[netscript.streams.cdc] unrecognized producer write outcome status',
        { streamKey: change.streamKey, eventId: item.eventId },
      );
    }

    return Object.freeze({ deliveredCount, checkpoint: commit.checkpoint });
  };

  return Object.freeze({
    publishCommit,
    async deliver(commit: CdcCommitContract): Promise<Readonly<{ readonly status: 'delivered' }>> {
      await publishCommit(commit);
      return Object.freeze({ status: 'delivered' as const });
    },
  });
}
