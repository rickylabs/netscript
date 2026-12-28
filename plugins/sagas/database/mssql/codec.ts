/**
 * Envelope and transition-record hydration codecs for SQL Server `ns_sagas`.
 *
 * @module
 */

import { z } from 'zod';
import {
  SAGA_DURABILITY_TIERS,
  SAGA_INSTANCE_STATUSES,
  type SagaInstanceId,
  type SagaState,
  type SagaStateEnvelope,
  type SagaTransitionRecord,
} from '@netscript/plugin-sagas-core/domain';

const metadataSchema = z.object({
  instanceId: z.string(),
  version: z.number().int().nonnegative(),
  status: z.enum(SAGA_INSTANCE_STATUSES),
  durability: z.enum(SAGA_DURABILITY_TIERS),
  createdAt: z.union([z.iso.datetime(), z.date()]),
  updatedAt: z.union([z.iso.datetime(), z.date()]),
  completedAt: z.union([z.iso.datetime(), z.date()]).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
  compensationError: z.object({ name: z.string(), message: z.string() }).optional(),
}).passthrough();

const envelopeSchema = z.object({
  metadata: metadataSchema,
  state: z.record(z.string(), z.unknown()),
});

const historySchema = z.object({
  version: z.number().int().positive(),
  transition: z.object({
    from: z.record(z.string(), z.unknown()),
    to: z.record(z.string(), z.unknown()),
    status: metadataSchema.shape.status,
    occurredAt: z.union([z.iso.datetime(), z.date()]),
    message: z.object({
      type: z.string(),
      payload: z.unknown(),
      occurredAt: z.union([z.iso.datetime(), z.date()]).optional(),
    }).passthrough(),
  }),
});

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Serialize an arbitrary saga JSON document for SQL Server `nvarchar(max)` columns. */
export function serializeJsonString<T>(value: T): string {
  return JSON.stringify(value);
}

/** Parse a stored JSON string or object column from SQL Server. */
export function parseJsonColumn(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

/** Validate and rehydrate a stored `[ns_sagas].[saga_runtime_state]` envelope row. */
export function hydrateEnvelope<TState extends SagaState>(
  value: unknown,
): SagaStateEnvelope<TState> {
  const parsed = envelopeSchema.parse(parseJsonColumn(value));
  const metadata = parsed.metadata;
  return {
    metadata: {
      ...metadata,
      instanceId: metadata.instanceId as SagaInstanceId,
      createdAt: toDate(metadata.createdAt),
      updatedAt: toDate(metadata.updatedAt),
      ...(metadata.completedAt !== undefined
        ? { completedAt: toDate(metadata.completedAt) }
        : { completedAt: undefined }),
    },
    state: parsed.state as TState,
  };
}

/** Validate and rehydrate a stored `[ns_sagas].[saga_runtime_transition]` history row. */
export function hydrateHistory<TState extends SagaState>(
  value: unknown,
): SagaTransitionRecord<TState> {
  const parsed = historySchema.parse(parseJsonColumn(value));
  return {
    version: parsed.version,
    transition: {
      ...parsed.transition,
      from: parsed.transition.from as TState,
      to: parsed.transition.to as TState,
      occurredAt: toDate(parsed.transition.occurredAt),
      message: {
        ...parsed.transition.message,
        ...(parsed.transition.message.occurredAt !== undefined
          ? { occurredAt: toDate(parsed.transition.message.occurredAt) }
          : { occurredAt: undefined }),
      },
    },
  };
}
