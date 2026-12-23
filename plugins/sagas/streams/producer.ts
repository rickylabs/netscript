import { createDurableStream, type DurableStreamProducer } from '@netscript/plugin-streams-core';
import type { StreamProducerPort } from '@netscript/plugin-streams-core';
import {
  parseSagaInstanceReadModel,
  SAGA_INSTANCE_PROJECTION_VERSION,
  type SagaInstanceProjection,
  type SagaInstanceProjectionPort,
} from '../src/runtime/saga-instance-projection.ts';
import { type SagasStreamDefinition, sagasStreamSchema } from './schema.ts';

export type { DurableStreamProducer, StreamProducerPort } from '@netscript/plugin-streams-core';
export type { SagasStreamDefinition, StateSchema, StreamStateDefinition } from './schema.ts';

const STREAM_PATH = '/sagas/instances';
const PRODUCER_ID = 'sagas-service';

let producer: DurableStreamProducer<SagasStreamDefinition> | undefined;
let reconciliationStarted = false;

/** Selected database fields required to mirror saga instance state. */
export type SagaInstanceRecordSelect = {
  correlationId: true;
  sagaName: true;
  state: true;
  version: true;
  isCompleted: true;
  createdAt: true;
  updatedAt: true;
};

/** Minimal saga instance record shape returned by the read-side database client. */
export type SagaInstanceRecord = {
  correlationId: string;
  sagaName: string;
  state: unknown;
  version: number;
  isCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/** Minimal database client needed for saga stream state reconciliation. */
export interface SagaStreamDatabaseClient {
  /** Saga instance repository used for paged reconciliation. */
  sagaInstance: {
    /** Return a deterministic page of saga instance records. */
    findMany(args: {
      /** Stable ordering for deterministic stream mirrors. */
      orderBy: Array<{ updatedAt: 'asc' } | { correlationId: 'asc' }>;
      /** Maximum records to return. */
      take: number;
      /** Number of records to skip. */
      skip: number;
      /** Selected fields used by the mirror. */
      select: SagaInstanceRecordSelect;
    }): Promise<SagaInstanceRecord[]>;
  };
}

/** Options for bootstrapping saga state into durable streams. */
export interface SagasStreamMirrorOptions {
  /** Abort signal used to stop reconciliation. */
  readonly signal?: AbortSignal;
  /** Database client used to read existing saga instances. */
  readonly database?: SagaStreamDatabaseClient | null;
  /** Optional stream producer override (defaults to the shared sagas stream producer). */
  readonly producer?: StreamProducerPort;
}

/** Get or create the sagas stream producer. */
export function getSagasStreamProducer(): DurableStreamProducer<SagasStreamDefinition> {
  if (!producer) {
    producer = createDurableStream({
      streamPath: STREAM_PATH,
      schema: sagasStreamSchema,
      producerId: PRODUCER_ID,
    });
  }
  return producer;
}

/** Emits the post-transition saga projection into the durable stream transport. */
export class SagaStreamInstanceProjection implements SagaInstanceProjectionPort {
  readonly #producer: StreamProducerPort;

  /** Create a transition projector around the existing stream producer port. */
  constructor(streamProducer: StreamProducerPort = getSagasStreamProducer()) {
    this.#producer = streamProducer;
  }

  /** Upsert the latest saga state after each durable transition. */
  upsert(projection: SagaInstanceProjection): Promise<void> {
    this.#producer.upsert('sagaInstance', mapSagaProjectionToEntity(projection));
    return Promise.resolve();
  }
}

/** Mirror existing saga state snapshots into the durable streams server. */
export async function startSagasStreamMirror(
  input?: AbortSignal | SagasStreamMirrorOptions,
): Promise<void> {
  const options = normalizeMirrorOptions(input);
  await startSagaStateReconciliation(options.producer ?? getSagasStreamProducer(), options);
}

async function startSagaStateReconciliation(
  streamProducer: StreamProducerPort,
  options: SagasStreamMirrorOptions,
): Promise<void> {
  if (reconciliationStarted || !options.database) {
    return;
  }

  reconciliationStarted = true;
  const pageSize = 100;
  let offset = 0;

  try {
    while (!options.signal?.aborted) {
      const records = await options.database.sagaInstance.findMany({
        orderBy: [
          { updatedAt: 'asc' },
          { correlationId: 'asc' },
        ],
        take: pageSize,
        skip: offset,
        select: sagaInstanceRecordSelect(),
      });

      if (records.length === 0) {
        break;
      }

      for (const record of records) {
        streamProducer.upsert('sagaInstance', mapSagaRecordToEntity(record));
      }

      if (records.length < pageSize) {
        break;
      }

      offset += records.length;
    }
  } catch (error) {
    if (!(error instanceof Error && error.name === 'AbortError')) {
      console.error('[Sagas Stream] State reconciliation stopped unexpectedly:', error);
    }
  } finally {
    reconciliationStarted = false;
  }
}

/** Map persisted legacy or versioned projections to the same state shape as live updates. */
export function mapSagaRecordToEntity(record: SagaInstanceRecord): Record<string, unknown> {
  const state = isRecord(record.state) ? record.state : {};
  if (state.projectionVersion === SAGA_INSTANCE_PROJECTION_VERSION) {
    const instance = parseSagaInstanceReadModel(state);
    return {
      instanceId: `${record.sagaName}:${record.correlationId}`,
      sagaId: record.sagaName,
      correlationKey: record.correlationId,
      status: instance.status,
      state: instance.state,
      version: instance.version,
      messageCount: instance.messageCount,
      lastMessageType: instance.lastMessageType,
      startedAt: instance.createdAt,
      updatedAt: instance.updatedAt,
      completedAt: instance.completedAt,
    };
  }
  const metadata = isRecord(state.metadata) ? state.metadata : undefined;
  const version = typeof metadata?.version === 'number' ? metadata.version : record.version;
  const isCompleted = typeof metadata?.isCompleted === 'boolean'
    ? metadata.isCompleted
    : record.isCompleted;
  const updatedAt = toISOString(
    metadata && (metadata.updatedAt as string | Date | undefined)
      ? (metadata.updatedAt as string | Date | undefined)
      : record.updatedAt,
  );
  const createdAt = toISOString(
    metadata && (metadata.createdAt as string | Date | undefined)
      ? (metadata.createdAt as string | Date | undefined)
      : record.createdAt,
  );

  return {
    instanceId: `${record.sagaName}:${record.correlationId}`,
    sagaId: record.sagaName,
    correlationKey: record.correlationId,
    status: isCompleted ? 'completed' : 'running',
    state,
    version,
    messageCount: version,
    lastMessageType: typeof state.lastMessageType === 'string' ? state.lastMessageType : undefined,
    startedAt: createdAt,
    updatedAt,
    completedAt: isCompleted ? updatedAt : undefined,
  };
}

function mapSagaProjectionToEntity(
  projection: SagaInstanceProjection,
): Record<string, unknown> {
  const { metadata } = projection.envelope;
  const updatedAt = toISOString(metadata.updatedAt);
  const completedAt = metadata.completedAt === undefined
    ? undefined
    : toISOString(metadata.completedAt);
  return {
    instanceId: `${projection.sagaId}:${projection.correlationKey}`,
    sagaId: projection.sagaId,
    correlationKey: projection.correlationKey,
    status: metadata.status,
    state: projection.envelope.state,
    version: metadata.version,
    messageCount: metadata.version,
    lastMessageType: projection.transition.transition.message.type,
    startedAt: toISOString(metadata.createdAt),
    updatedAt,
    completedAt,
    traceparent: metadata.traceparent,
    tracestate: metadata.tracestate,
  };
}

function sagaInstanceRecordSelect(): SagaInstanceRecordSelect {
  return {
    correlationId: true,
    sagaName: true,
    state: true,
    version: true,
    isCompleted: true,
    createdAt: true,
    updatedAt: true,
  };
}

function normalizeMirrorOptions(
  input?: AbortSignal | SagasStreamMirrorOptions,
): SagasStreamMirrorOptions {
  if (isAbortSignal(input)) {
    return { signal: input };
  }
  return input ?? {};
}

function toISOString(value: string | Date | undefined): string {
  return value instanceof Date ? value.toISOString() : new Date(value ?? Date.now()).toISOString();
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return typeof value === 'object' && value !== null && 'aborted' in value &&
    'addEventListener' in value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
