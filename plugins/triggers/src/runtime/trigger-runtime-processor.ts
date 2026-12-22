import { loadTriggerRetention } from './load-trigger-retention.ts';
import { createQueue } from '@netscript/queue';
import { DEFAULT_TOPIC, type JobMessage } from '@netscript/plugin-workers-core/runtime';
import {
  DEFAULT_TRIGGER_CONCURRENCY_LIMIT,
  DEFAULT_TRIGGER_RECOVERY_SWEEP_INTERVAL_MS,
  type EnqueueJobAction,
  type TriggerActionResult,
  type TriggerEvent,
  type TriggerEventId,
  TriggersError,
} from '@netscript/plugin-triggers-core/domain';
import type {
  ProcessableTriggerDefinition,
  TriggerClockPort,
  TriggerDeferRecord,
  TriggerDeferSchedulerPort,
  TriggerDlqPort,
  TriggerEnabledStatePort,
  TriggerEventStorePort,
  TriggerEventSubscriptionPort,
  TriggerIdempotencyPort,
  TriggerProcessorPort,
  TriggerProcessorStopOptions,
  TriggerProcessResult,
} from '@netscript/plugin-triggers-core/ports';
import {
  createTriggerProcessor,
  type LoggerPort,
  runTriggerRecoveryLoop,
} from '@netscript/plugin-triggers-core/runtime';
import {
  KvTriggerDeferScheduler,
  KvTriggerDlqStore,
  KvTriggerEventStore,
  KvTriggerIdempotencyStore,
  openTriggerRuntimeKv,
} from '@netscript/plugin-triggers-core/stores';
import type { KvStore } from '@netscript/kv';
import { traceJobDispatch } from '@netscript/telemetry/instrumentation';
import {
  NetScriptAttributeDomains,
  NetScriptCorrelationAttributes,
  SpanNames,
  TriggerAttributes,
} from '@netscript/telemetry/attributes';
import {
  type Context,
  contextWithSpan,
  resolveParentContextFromHeaders,
  withContextAsync,
} from '@netscript/telemetry/context';
import {
  createSpan,
  getTriggerTracer,
  SpanKind,
  SpanStatusCode,
  type Tracer,
} from '@netscript/telemetry/tracer';

/** Options for constructing the plugin trigger processor runtime. */
export type RuntimeTriggerProcessorOptions = Readonly<{
  kv?: KvStore;
  /** Terminal KV history retention resolved once at process startup. */
  kvRetentionDays?: number | ((triggerId: string) => number);
  idempotency?: TriggerIdempotencyPort;
  dlq?: TriggerDlqPort;
  jobQueue?: ReturnType<typeof createQueue<JobMessage>>;
  eventSubscription?: TriggerEventSubscriptionPort;
  /** Shared ingress event store, also used to settle deferred replay and crash recovery history. */
  eventStore?: TriggerEventStorePort;
  enabledState?: TriggerEnabledStatePort;
  deferScheduler?: TriggerDeferSchedulerPort;
  definitions?: readonly ProcessableTriggerDefinition[];
  clock?: TriggerClockPort;
  /** Tracer override; defaults to the shared trigger-domain facade tracer. */
  tracer?: Tracer;
  /** Default concurrency limit; falls back to `TRIGGER_CONCURRENCY` env or 10. */
  concurrency?: number;
  /** Active idempotency lease TTL for the default KV idempotency store. */
  activeClaimTtlMs?: number;
  /** Interval in milliseconds for sweeping uncompleted pending/in-flight events (`0` disables). */
  recoverySweepIntervalMs?: number;
  /** Optional structured logger for runtime processor and recovery sweep diagnostics. */
  logger?: LoggerPort;
}>;

const TRIGGER_CONCURRENCY_ENV = 'TRIGGER_CONCURRENCY';

function resolveTriggerConcurrencyLimit(explicit: number | undefined): number {
  const raw = explicit === undefined ? Deno.env.get(TRIGGER_CONCURRENCY_ENV)?.trim() : undefined;
  const parsed = explicit ?? (raw ? Number(raw) : DEFAULT_TRIGGER_CONCURRENCY_LIMIT);
  if (!Number.isInteger(parsed) || parsed < 1) {
    const label = explicit === undefined ? `${TRIGGER_CONCURRENCY_ENV} ("${raw}")` : 'concurrency';
    throw TriggersError.validationFailed(`Trigger ${label} must be a positive integer.`);
  }
  return parsed;
}

/** Create the trigger processor used by plugin service and background runtimes. */
export async function createRuntimeTriggerProcessor(
  options: RuntimeTriggerProcessorOptions = {},
): Promise<TriggerProcessorPort> {
  const defaultConcurrencyLimit = resolveTriggerConcurrencyLimit(options.concurrency);
  const needsKv = options.idempotency === undefined || options.dlq === undefined ||
    options.deferScheduler === undefined;
  const kv = needsKv ? options.kv ?? await openTriggerRuntimeKv() : options.kv;
  const kvRetentionDays = options.kvRetentionDays ?? await loadTriggerRetention();
  const queue = options.jobQueue ?? createQueue<JobMessage>('jobs');
  const deferScheduler = options.deferScheduler ??
    new KvTriggerDeferScheduler({ kv: requireKv(kv), clock: options.clock });
  const processor = createTriggerProcessor({
    idempotency: options.idempotency ??
      new KvTriggerIdempotencyStore({
        kv: requireKv(kv),
        activeTtlMs: options.activeClaimTtlMs,
        now: options.clock === undefined ? undefined : () => options.clock!.now(),
      }),
    dlq: options.dlq ??
      new KvTriggerDlqStore({ kv: requireKv(kv), kvRetentionDays }),
    dispatchAction: async (action, event, definition) => {
      await dispatchTriggerAction(action, event, definition, queue, deferScheduler);
    },
    eventSubscription: options.eventSubscription,
    logger: options.logger,
    now: options.clock === undefined ? undefined : () => options.clock?.now() ?? new Date(),
    defaultConcurrencyLimit,
  });

  const traced = new TracedTriggerProcessor(processor, options.tracer);
  const enabled = options.enabledState === undefined
    ? traced
    : createEnabledTriggerProcessor(traced, options.enabledState);
  return new DeferredTriggerProcessor(
    enabled,
    deferScheduler,
    options.definitions ?? [],
    options.clock,
    options.eventStore ?? (kv === undefined ? undefined : new KvTriggerEventStore({
      kv,
      kvRetentionDays,
      now: options.clock === undefined ? undefined : () => options.clock!.now(),
    })),
    options.eventSubscription,
    options.recoverySweepIntervalMs,
    options.logger,
  );
}

/** Decorate a trigger processor with authoritative enabled-state enforcement. */
export function createEnabledTriggerProcessor(
  processor: TriggerProcessorPort,
  enabledState: TriggerEnabledStatePort,
): TriggerProcessorPort {
  return new EnabledTriggerProcessor(processor, enabledState);
}

class EnabledTriggerProcessor implements TriggerProcessorPort {
  readonly #processor: TriggerProcessorPort;
  readonly #enabledState: TriggerEnabledStatePort;

  constructor(processor: TriggerProcessorPort, enabledState: TriggerEnabledStatePort) {
    this.#processor = processor;
    this.#enabledState = enabledState;
  }

  async process<TDefinition extends ProcessableTriggerDefinition>(
    event: TriggerEvent,
    definition: TDefinition,
  ): Promise<TriggerProcessResult> {
    if (!await this.#enabledState.isEnabled(definition.id)) {
      throw TriggersError.validationFailed(`Trigger ${definition.id} is disabled.`);
    }
    return await this.#processor.process(event, definition);
  }

  stop(options?: TriggerProcessorStopOptions): Promise<void> {
    return this.#processor.stop(options);
  }
}

class DeferredTriggerProcessor implements TriggerProcessorPort {
  readonly #processor: TriggerProcessorPort;
  readonly #scheduler: TriggerDeferSchedulerPort;
  readonly #definitions = new Map<string, ProcessableTriggerDefinition>();
  readonly #clock: TriggerClockPort | undefined;
  readonly #eventStore?: TriggerEventStorePort;
  readonly #eventSubscription?: TriggerEventSubscriptionPort;
  readonly #activeEventIds = new Set<string>();
  readonly #controller = new AbortController();
  readonly #run: Promise<void>;
  readonly #sweepRun: Promise<void>;
  #runError: unknown;

  constructor(
    processor: TriggerProcessorPort,
    scheduler: TriggerDeferSchedulerPort,
    definitions: readonly ProcessableTriggerDefinition[],
    clock?: TriggerClockPort,
    eventStore?: TriggerEventStorePort,
    eventSubscription?: TriggerEventSubscriptionPort,
    recoverySweepIntervalMs?: number,
    logger?: LoggerPort,
  ) {
    this.#processor = processor;
    this.#scheduler = scheduler;
    this.#clock = clock;
    this.#eventStore = eventStore;
    this.#eventSubscription = eventSubscription;
    for (const definition of definitions) this.#definitions.set(definition.id, definition);
    this.#run = scheduler.run((record) => this.#replay(record), {
      signal: this.#controller.signal,
    }).catch((error) => {
      if (!this.#controller.signal.aborted) this.#runError = error;
    });
    const logSweep = (eventName: string, error: unknown): void => {
      logger?.warn(eventName, { error: error instanceof Error ? error.message : String(error) });
    };
    const sweepIntervalMs = recoverySweepIntervalMs ?? DEFAULT_TRIGGER_RECOVERY_SWEEP_INTERVAL_MS;
    const periodicSweep = clock === undefined || recoverySweepIntervalMs !== undefined;
    this.#sweepRun = this.#eventStore !== undefined && sweepIntervalMs > 0
      ? runTriggerRecoveryLoop({
        eventStore: this.#eventStore,
        definitions: this.#definitions,
        activeEventIds: this.#activeEventIds,
        process: (event, definition) => this.process(event, definition),
        eventSubscription: this.#eventSubscription,
        now: () => this.#clock?.now() ?? new Date(),
        signal: this.#controller.signal,
        intervalMs: sweepIntervalMs,
        periodic: periodicSweep,
        onSweepError: (error) => logSweep('trigger.recovery.sweep_failed', error),
      }).catch((error) => {
        if (!this.#controller.signal.aborted) logSweep('trigger.recovery.loop_failed', error);
      })
      : Promise.resolve();
  }

  async process<TDefinition extends ProcessableTriggerDefinition>(
    event: TriggerEvent,
    definition: TDefinition,
  ): Promise<TriggerProcessResult> {
    if (this.#runError !== undefined) throw this.#runError;
    this.#definitions.set(definition.id, definition);
    this.#activeEventIds.add(event.id);
    try {
      return await this.#processor.process(event, definition);
    } finally {
      this.#activeEventIds.delete(event.id);
    }
  }

  async stop(options?: TriggerProcessorStopOptions): Promise<void> {
    this.#controller.abort();
    const drainTimeoutMs = options?.drainTimeoutMs;
    const stopAll = Promise.allSettled([this.#run, this.#sweepRun, this.#processor.stop(options)]);
    if (drainTimeoutMs === undefined) {
      await stopAll;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        stopAll,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, drainTimeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async #replay(record: TriggerDeferRecord): Promise<void> {
    const definition = this.#definitions.get(record.triggerId);
    if (definition === undefined) {
      throw TriggersError.validationFailed(
        `Deferred trigger definition ${record.triggerId} is not registered.`,
      );
    }
    const now = (this.#clock?.now() ?? new Date()).toISOString();
    const replayId = `${record.event.id}:defer:${record.id}` as TriggerEventId;
    const replayEvent: TriggerEvent = {
      ...record.event,
      id: replayId,
      status: 'pending',
      attempt: record.event.attempt + 1,
      detectedAt: now,
      updatedAt: now,
      idempotencyKey: replayId,
    };
    this.#activeEventIds.add(replayId);
    try {
      await this.#eventStore?.save(replayEvent);
      const result = await this.#processor.process(replayEvent, definition);
      await this.#eventStore?.updateStatus(replayId, result.status);
      // The original deferral has fired; any further deferral belongs to the new replay event.
      await this.#eventStore?.updateStatus(
        record.event.id,
        result.status === 'failed' || result.status === 'dlq' ? result.status : 'completed',
      );
    } finally {
      this.#activeEventIds.delete(replayId);
    }
  }
}

function requireKv(kv: KvStore | undefined): KvStore {
  if (kv === undefined) {
    throw new Error('Trigger runtime KV is required to construct default stores.');
  }
  return kv;
}

class TracedTriggerProcessor implements TriggerProcessorPort {
  readonly #processor: TriggerProcessorPort;
  readonly #tracer: Tracer;

  constructor(processor: TriggerProcessorPort, tracer?: Tracer) {
    this.#processor = processor;
    // Converge onto the shared trigger-domain facade tracer (TC-13) instead of
    // a private `getTracer('@netscript/triggers')` instance.
    this.#tracer = tracer ?? getTriggerTracer();
  }

  async process<TDefinition extends ProcessableTriggerDefinition>(
    event: TriggerEvent,
    definition: TDefinition,
  ): Promise<TriggerProcessResult> {
    // Each delivery follows its durable carrier, never the processor's lifetime.
    // Without a valid carrier ingress starts a root; detect/process stay beneath it.
    const parentContext = resolveParentContextFromHeaders(
      event.traceparent
        ? {
          traceparent: event.traceparent,
          ...(event.tracestate ? { tracestate: event.tracestate } : {}),
        }
        : undefined,
    );

    const attributes = {
      [TriggerAttributes.TRIGGER_ID]: String(event.triggerId),
      [TriggerAttributes.EVENT_ID]: String(event.id),
      [TriggerAttributes.EVENT_KIND]: String(event.kind),
      [TriggerAttributes.EVENT_STATUS]: String(event.status),
      [NetScriptCorrelationAttributes.CORRELATION_ID]: String(event.id),
      [NetScriptAttributeDomains.OUTCOME]: 'pending',
    };

    return await this.#runSpan(
      SpanNames.TRIGGER_INGRESS,
      SpanKind.SERVER,
      attributes,
      parentContext,
      (ingressContext) =>
        this.#runSpan(
          SpanNames.TRIGGER_DETECT,
          SpanKind.INTERNAL,
          attributes,
          ingressContext,
          (detectContext) =>
            this.#runSpan(
              SpanNames.TRIGGER_PROCESS,
              SpanKind.INTERNAL,
              attributes,
              detectContext,
              (processContext) =>
                withContextAsync(
                  processContext,
                  async () => await this.#processor.process(event, definition),
                ),
            ),
        ),
    );
  }

  /**
   * Start a span parented under `parentContext`, run `fn` with the span's own
   * context threaded explicitly (so nesting holds without a global context
   * manager), record OK/ERROR status, and end the span.
   */
  async #runSpan<T>(
    name: string,
    kind: SpanKind,
    attributes: Readonly<Record<string, string>>,
    parentContext: Context | undefined,
    fn: (childContext: Context) => Promise<T>,
  ): Promise<T> {
    const span = createSpan(this.#tracer, name, { kind, attributes, parentContext });
    const childContext = contextWithSpan(span, parentContext);
    try {
      const result = await fn(childContext);
      span.setAttribute(NetScriptAttributeDomains.OUTCOME, 'completed');
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      span.setAttribute(NetScriptAttributeDomains.OUTCOME, 'failed');
      span.setStatus({ code: SpanStatusCode.ERROR, message });
      if (error instanceof Error) {
        span.recordException(error);
      }
      throw error;
    } finally {
      span.end();
    }
  }

  stop(options?: TriggerProcessorStopOptions): Promise<void> {
    return this.#processor.stop(options);
  }
}

async function dispatchTriggerAction(
  action: TriggerActionResult,
  event: TriggerEvent,
  definition: Readonly<{ id: string }>,
  queue: ReturnType<typeof createQueue<JobMessage>>,
  deferScheduler: TriggerDeferSchedulerPort,
): Promise<void> {
  if (action.kind === 'defer') {
    await deferScheduler.schedule({ action, event });
    return;
  }

  await enqueueWorkerJob(action, event, definition, queue);
}

async function enqueueWorkerJob(
  action: EnqueueJobAction,
  event: TriggerEvent,
  definition: Readonly<{ id: string }>,
  queue: ReturnType<typeof createQueue<JobMessage>>,
): Promise<void> {
  const idempotencyKey = action.options.idempotencyKey ?? event.idempotencyKey ?? event.id;
  const message: JobMessage = {
    jobId: action.jobId,
    topic: action.job.topic ?? DEFAULT_TOPIC,
    triggeredBy: 'event',
    triggeredAt: new Date().toISOString(),
    payload: normalizePayload(action.options.payload),
    idempotencyKey,
    priority: action.options.priority ?? 50,
    correlationId: event.id,
  };

  await traceJobDispatch(
    {
      job: {
        id: action.jobId,
        name: action.job.name,
        entrypoint: action.job.entrypoint,
      },
      triggeredBy: 'event',
      queueName: 'jobs',
      priority: message.priority,
      payload: message.payload,
    },
    async (headers) => {
      await queue.enqueue(
        {
          ...message,
          traceparent: headers.traceparent,
          tracestate: headers.tracestate,
        },
        {
          priority: message.priority,
          deduplicationId: idempotencyKey,
          headers: {
            ...headers,
            'trigger-id': String(definition.id),
            'trigger-event-id': String(event.id),
          },
        },
      );
    },
  );
}

function normalizePayload(payload: unknown): Record<string, unknown> | undefined {
  if (payload === undefined) {
    return undefined;
  }
  if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return { value: payload };
}
