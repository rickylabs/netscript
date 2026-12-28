import { withEventMeta } from '@orpc/server';
import { abortable } from '@std/async';
import { KvSagaEventFeed } from '@netscript/plugin-sagas-core/adapters';
import type { PluginCapabilities } from '@netscript/plugin/contract-base';
import { getKv } from '@netscript/kv';
import { notFound } from '@netscript/contracts';
import { getTraceContext } from '@netscript/telemetry/context';
import { getActiveSpan } from '@netscript/telemetry/tracer';
import { validatePrincipalExpiry } from '@netscript/service/auth';
import { getSagaMetadata, listSagaMetadata } from '../saga-registry.ts';
import {
  SagaEventFeedError,
  SagasError,
  type SagaSSEEvent,
} from '@netscript/plugin-sagas-core/domain';
import { SagaAttributes, SagaSpanEvents } from '@netscript/plugin-sagas-core/telemetry';
import { router, type SagasHandlers } from './router-context.ts';
import {
  buildSagaInstanceWhere,
  findSagaInstanceKv,
  hasSagaInstanceDbClient,
  listSagaInstanceKv,
  mapDbRecordToSagaInstance,
  mapHistoryEntry,
  mapSagaToResponse,
} from './v1-helpers.ts';
import type { SagaInstanceKv } from './v1-helpers.ts';
import { decideSagaStream, type SagaStreamDecision, streamedSagaEvent } from './stream-access.ts';
import type {
  PublishSagaMessageOptions,
  SagaPublishEvent,
  SagaPublishEventWriter,
  SagaPublishMessageInput,
  SagaPublishMessageOutput,
  SagaRuntimeMessage,
  SagaServiceContext,
} from './v1-types.ts';

const DEFAULT_SAGA_PUBLISH_TIMEOUT_MS = 5_000;

/**
 * Withheld events after which a heartbeat moves the cursor of the subscriber. The journal retains
 * 256 events. A heartbeat per event would show the subscriber the traffic of others.
 */
const WITHHELD_EVENTS_PER_CURSOR = 64;

/**
 * Capabilities document advertised by the running sagas service.
 *
 * Grounded in sagas ground truth: the published plugin package name, the served
 * contract versions, the v1 contract route groups, and the plugin's advertised
 * capability tags.
 */
const sagasCapabilities: PluginCapabilities = {
  pluginName: '@netscript/plugin-sagas',
  contractVersions: ['v1'],
  routeGroups: ['sagas', 'instances', 'history', 'publish', 'subscribe'],
  capabilities: [
    'saga-orchestration',
    'message-publishing',
    'instance-tracking',
    'sse-streaming',
  ],
};

/** Every v1 route key the sagas contract exposes (incl. the base `describe`). */
type SagasV1RouteKey =
  | 'describe'
  | 'listSagas'
  | 'getSaga'
  | 'listInstances'
  | 'getInstance'
  | 'getInstanceHistory'
  | 'publish'
  | 'subscribe';

/** V1 saga contract handlers, contract-bound and precisely typed per route. */
export const sagasV1: SagasHandlers<SagasV1RouteKey> = {
  /** Mandatory base seam `describe` route. */
  describe: router.describe.handler(() => sagasCapabilities),

  /** List all registered saga definitions with optional filtering. */
  listSagas: router.listSagas.handler(async ({ input }) => {
    const { limit, offset, topic, enabled } = input;
    const allSagas = await listSagaMetadata({ topic });
    const filtered = enabled !== undefined
      ? allSagas.filter((saga) => (saga.enabled ?? true) === enabled)
      : allSagas;
    const paginated = filtered.slice(offset, offset + limit);

    return {
      sagas: paginated.map((saga) => mapSagaToResponse(saga)),
      total: filtered.length,
      limit,
      offset,
    };
  }),

  /** Get a specific saga definition by ID. */
  getSaga: router.getSaga.handler(async ({ input, errors, path }) => {
    const saga = await getSagaMetadata(input.id);
    if (!saga) {
      notFound({ errors, path, resourceId: input.id });
      throw new Error('Not found');
    }
    return mapSagaToResponse(saga);
  }),

  /** List saga instances with optional filtering. */
  listInstances: router.listInstances.handler(async ({ input, context }) => {
    const { db } = context;
    const { limit, offset, sagaName, status } = input;

    if (context.useKvProjection !== true && hasSagaInstanceDbClient(db)) {
      const whereClause = buildSagaInstanceWhere(sagaName, status);
      const [records, total] = await Promise.all([
        db.sagaInstance.findMany({
          where: whereClause,
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
        }),
        db.sagaInstance.count({ where: whereClause }),
      ]);

      return {
        instances: records.map((record) => mapDbRecordToSagaInstance(record, sagaName)),
        total,
        limit,
        offset,
      };
    }

    const instances: SagaInstanceKv[] = (await listSagaInstanceKv()).filter((instance) =>
      (sagaName === undefined || instance.sagaName === sagaName) &&
      (status === undefined || status === null || instance.status === status)
    );

    const total = instances.length;
    return {
      instances: instances.slice(offset, offset + limit),
      total,
      limit,
      offset,
    };
  }),

  /** Get a specific saga instance by name and correlation ID. */
  getInstance: router.getInstance.handler(async ({ input, errors, path, context }) => {
    const { sagaName, correlationId } = input;
    const hasDatabaseProjection = context.useKvProjection !== true &&
      hasSagaInstanceDbClient(context.db);
    if (context.sagaStore || context.useKvProjection === true || !hasDatabaseProjection) {
      const instance = await findSagaInstanceKv(sagaName, correlationId, context.sagaStore);
      if (instance) {
        return instance;
      }
      if (!hasDatabaseProjection) {
        notFound({ errors, path, resourceId: `${sagaName}/${correlationId}` });
        throw new Error('Not found');
      }
    }
    const record = await context.db.sagaInstance.findFirst({
      where: { sagaName, correlationId },
    });

    if (!record) {
      notFound({ errors, path, resourceId: `${sagaName}/${correlationId}` });
      throw new Error('Not found');
    }

    return mapDbRecordToSagaInstance(record, sagaName);
  }),

  /** Publish a message to trigger saga state transitions. */
  publish: router.publish.handler(async ({ input, context, signal }) => {
    const traceContext = getTraceContext();
    return await publishSagaMessage(input, {
      runtime: contextSagaRuntime(context),
      traceHeaders: traceContextToHeaders(traceContext),
      timeoutMs: context.publishTimeoutMs,
      signal,
    });
  }),

  /**
   * Subscribe to live saga events over SSE. The hook of the service decides before the stream
   * opens and again for each event. The stream ends when the principal expires.
   */
  subscribe: router.subscribe.handler(async ({ input, context, signal, lastEventId, errors }) => {
    const { principal, streamAuthorizer } = context;
    const sagaName = input?.sagaName;
    const requireUnexpiredPrincipal = (): void => {
      const expiry = principal && validatePrincipalExpiry(principal, Date.now());
      if (expiry?.ok === false) throw errors.UNAUTHORIZED({ data: { reason: expiry.reason } });
    };
    const decide = async (event?: SagaSSEEvent): Promise<SagaStreamDecision> => {
      let decision: SagaStreamDecision;
      try {
        decision = await decideSagaStream(streamAuthorizer, { principal, sagaName, event }, {
          signal,
          timeoutMs: context.streamDecisionTimeoutMs,
        });
      } catch (error) {
        signal?.throwIfAborted();
        console.error('[Sagas API] The stream authorizer failed:', describeError(error));
        throw errors.SERVICE_UNAVAILABLE({ data: { reason: 'unavailable' } });
      }
      // The principal can expire while the hook decides.
      requireUnexpiredPrincipal();
      return decision;
    };

    const heartbeat = (id: string | undefined, data?: SagaSSEEvent['data']): SagaSSEEvent =>
      withEventMeta({
        type: 'heartbeat',
        timestamp: new Date().toISOString(),
        ...(data === undefined ? {} : { data }),
      }, { ...(id === undefined ? {} : { id }), retry: 5000 });

    requireUnexpiredPrincipal();
    const opening = await decide();
    if (!opening.allow) {
      const refusal = { data: { reason: opening.reason } };
      throw principal ? errors.FORBIDDEN(refusal) : errors.UNAUTHORIZED(refusal);
    }

    return (async function* () {
      let withheld = 0;
      try {
        const feed = new KvSagaEventFeed(await getKv());
        for await (const item of feed.subscribe({ afterId: lastEventId, signal })) {
          if (item.type === 'ready') {
            yield heartbeat(item.id, { connected: true });
            continue;
          }
          requireUnexpiredPrincipal();
          const matches = !sagaName || item.event.sagaName === sagaName;
          const decision = matches ? await decide(item.event) : undefined;
          if (!decision?.allow) {
            withheld++;
            if (withheld % WITHHELD_EVENTS_PER_CURSOR === 0) yield heartbeat(item.id);
            continue;
          }
          withheld = 0;
          yield withEventMeta(streamedSagaEvent(item.event, decision), {
            id: item.id,
            retry: 5000,
          });
        }
      } catch (error) {
        if (!(error instanceof SagaEventFeedError)) throw error;
        const code = error.reason === 'invalid-cursor'
          ? 'BAD_REQUEST'
          : error.reason === 'history-lost'
          ? 'CONFLICT'
          : 'SERVICE_UNAVAILABLE';
        throw errors[code]({
          message: error.message,
          cause: error,
          data: { reason: error.reason, oldestId: error.oldestId, latestId: error.latestId },
        });
      }
    })();
  }),

  /** Get execution history for a saga instance. */
  getInstanceHistory: router.getInstanceHistory.handler(async ({ input, context }) => {
    const { db } = context;
    const { sagaName, correlationId, limit = 50, offset = 0 } = input;

    try {
      const [history, total] = await Promise.all([
        db.sagaExecutionHistory.findMany({
          where: { sagaName, correlationId },
          orderBy: { transitionAt: 'desc' },
          take: limit,
          skip: offset,
        }),
        db.sagaExecutionHistory.count({ where: { sagaName, correlationId } }),
      ]);

      return { history: history.map((entry) => mapHistoryEntry(entry)), total };
    } catch (error) {
      console.error('[Sagas API] Error fetching instance history:', error);
      return { history: [], total: 0 };
    }
  }),
};

/**
 * Publish a contract message and answer with its acceptance.
 *
 * The runtime accepts the message first. Its event on the live stream follows: it is an
 * observation in another store, so losing it is logged and traced but never fails the request.
 */
export async function publishSagaMessage(
  input: SagaPublishMessageInput,
  options: PublishSagaMessageOptions,
): Promise<SagaPublishMessageOutput> {
  const { type, payload, correlationId, idempotencyKey, concurrencyKey } = input;
  const correlation = {
    correlationId,
    ...(input.correlationKey === undefined ? {} : { correlationKey: input.correlationKey }),
  };
  const correlationKey = input.correlationKey ?? correlationId;
  const message: SagaRuntimeMessage = Object.freeze({
    type,
    payload: payload ?? {},
    correlationKey,
    // The runtime derives the flow from the key, so only a different identifier has to travel.
    ...(correlationId === correlationKey ? {} : { correlationId }),
    idempotencyKey,
    concurrencyKey,
    occurredAt: new Date(),
    traceparent: options.traceHeaders?.traceparent,
    tracestate: options.traceHeaders?.tracestate,
  });
  const timeoutMs = options.timeoutMs ?? DEFAULT_SAGA_PUBLISH_TIMEOUT_MS;
  const startedAt = performance.now();

  options.signal?.throwIfAborted();
  await publishWithinDeadline(
    options.runtime.publish(message, {
      idempotencyKey,
      concurrencyKey,
      traceparent: message.traceparent,
      tracestate: message.tracestate,
    }),
    timeoutMs,
    options.signal,
  );

  await recordPublishEvent(
    {
      type: 'saga:message_received',
      timestamp: new Date().toISOString(),
      ...correlation,
      data: { messageType: type, ...correlation, payload, headers: options.traceHeaders ?? {} },
    },
    type,
    options.writeEvent ?? writeSagaPublishEvent,
    Math.max(0, timeoutMs - (performance.now() - startedAt)),
  );

  return { published: true, messageType: type, ...correlation };
}

/** Write the stream event of an accepted message; a failure is reported, never thrown. */
async function recordPublishEvent(
  event: SagaPublishEvent,
  messageType: string,
  write: SagaPublishEventWriter,
  timeoutMs: number,
): Promise<void> {
  // The client may be gone by now, so only the publish deadline ends the write.
  const deadline = AbortSignal.timeout(Math.ceil(timeoutMs));
  try {
    await abortable(write(event, deadline), deadline);
  } catch (error) {
    console.error(
      `[Sagas API] Message ${messageType} was accepted, but its stream event was not written:`,
      describeError(error),
    );
    getActiveSpan()?.addEvent(SagaSpanEvents.EVENT_WRITE_FAILED, {
      [SagaAttributes.SAGA_EVENT_TYPE]: messageType,
      [SagaAttributes.ERROR_CLASS]: error instanceof Error ? error.name : typeof error,
    });
  }
}

/** Name and message of an error and its cause. The objects may carry a stored payload. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const own = `${error.name}: ${error.message}`;
  return error.cause instanceof Error ? `${own} (${describeError(error.cause)})` : own;
}

async function publishWithinDeadline(
  publish: Promise<unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw SagasError.validationFailed('Saga publish timeout must be a positive number.');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(SagasError.retryable(`Saga publish did not settle within ${timeoutMs}ms.`)),
      timeoutMs,
    );
  });
  try {
    const pending = Promise.race([publish, timeout]);
    await (signal ? abortable(pending, signal) : pending);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function contextSagaRuntime(context: SagaServiceContext) {
  if (context.sagaRuntime) {
    return context.sagaRuntime;
  }
  throw SagasError.validationFailed('Sagas API publish requires a started saga runtime.');
}

async function writeSagaPublishEvent(event: SagaPublishEvent, signal: AbortSignal): Promise<void> {
  const kv = await getKv();
  await new KvSagaEventFeed(kv).append(event, { signal });
}

function traceContextToHeaders(
  traceContext: ReturnType<typeof getTraceContext>,
): Readonly<Record<string, string>> {
  if (!traceContext) {
    return Object.freeze({});
  }
  return Object.freeze({
    traceparent: traceContext.traceparent,
    ...(traceContext.tracestate ? { tracestate: traceContext.tracestate } : {}),
  });
}
