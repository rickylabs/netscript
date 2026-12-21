/**
 * Runtime start APIs for Aspire-managed workers plugin background processes.
 *
 * @module
 */

// Register Redis/Garnet KV adapter before createWorkersServiceRuntime() calls getKv().
import '@netscript/kv/redis';
import { createQueue } from '@netscript/queue';
import { deadline } from '@std/async';
import {
  resolveWorkerDrainBudget,
  type WorkerDrainBudget,
} from '@netscript/plugin-workers-core/shutdown';
import { loadWorkersConfig } from '../src/runtime/workers-config.ts';

import type { JobMessage } from '@netscript/plugin-workers-core/runtime';
export type { WorkerLifecycleState } from '@netscript/plugin-workers-core/shutdown';
import { readSeedSampleRequest, watchSeedSample } from '../src/runtime/seed-sample.ts';
import { getKv } from '@netscript/kv';
import type { ChildHealthMonitor, ChildHealthSnapshot } from '@netscript/plugin/health';
import { createDefaultTaskExecutor } from '@netscript/plugin-workers-core/executor';
import type { StaticJobRegistry } from '@netscript/plugin-workers-core/runtime';
export {
  describeGeneratedJobRegistry,
  GeneratedJobRegistryError,
  type GeneratedWorkersJobRegistry,
  loadGeneratedJobRegistry,
  projectFileUrl,
  registerGeneratedJobRegistry,
  registerStaticJobDefinitions,
  resolveGeneratedJobRegistryUrl,
  type StaticJobDefinitionRegistrar,
  type StaticJobDefinitionRegistry,
  WORKERS_JOB_REGISTRY_PATH,
} from '../src/runtime/generated-jobs.ts';
import {
  describeGeneratedJobRegistry,
  type GeneratedWorkersJobRegistry,
  loadGeneratedJobRegistry,
  registerGeneratedJobRegistry,
  registerStaticJobDefinitions,
  type StaticJobDefinitionRegistrar,
  type StaticJobDefinitionRegistry,
} from '../src/runtime/generated-jobs.ts';
import { resolveWorkersConcurrency } from '../src/runtime/concurrency.ts';
import { createWorkersServiceRuntime } from '../services/src/service-runtime.ts';
import { createStreamMutationHook } from '../streams/server.ts';
import { Scheduler, Worker } from '../worker/mod.ts';

const SEED_WATCH_SHUTDOWN_MS = 2_000;

/**
 * Register the project's generated jobs into a runtime, failing loudly on a partial load.
 *
 * Called by every background entrypoint. When `definitions` is supplied (generated
 * runtime glue already loaded the module) it is registered as-is; otherwise the
 * registry is resolved and loaded from the project root. Skipping this step is what
 * left `bin/worker.ts` and `bin/scheduler.ts` running with plugin jobs only.
 */
async function registerProjectJobs(
  runtime: Readonly<{ jobRegistry: StaticJobDefinitionRegistrar }>,
  definitions?: StaticJobDefinitionRegistry,
): Promise<GeneratedWorkersJobRegistry | undefined> {
  if (definitions) {
    await registerStaticJobDefinitions(runtime.jobRegistry, definitions);
    return undefined;
  }

  const loaded = await registerGeneratedJobRegistry(
    runtime.jobRegistry,
    await loadGeneratedJobRegistry(),
  );
  console.log(`[Workers Runtime] ${describeGeneratedJobRegistry(loaded)}`);
  return loaded;
}

/** Options for starting only the workers job execution process. */
export type StartWorkerProcessOptions = Readonly<{
  /** Total stop budget, including cleanup and settlement; defaults to 25,000 ms. */
  drainTimeoutMs?: number;
  /** Handler abort cleanup, within the total; defaults to min(5,000, floor(total/5)). */
  abortGracePeriodMs?: number;
  /** Number of jobs the worker may execute concurrently. */
  concurrency?: number;
  /** Use the definitions returned by `loadGeneratedJobRegistry()`, including local payload schemas.
   * The generated `jobDefinitions` metadata map omits validators and is unsuitable for registration. */
  definitions?: StaticJobDefinitionRegistry;
  /** Project-relative directory containing job modules. */
  jobsDir?: string;
  /** Queue name consumed by the worker. */
  queueName?: string;
  /** Worker-pool registry used for isolated job execution. */
  registry?: StaticJobRegistry;
  /** Stable worker id used for telemetry and execution state. */
  workerId?: string;
}>;

/** Options for starting only the workers scheduler process. */
export type StartSchedulerProcessOptions = Readonly<{
  /** Use the definitions returned by `loadGeneratedJobRegistry()`, including local payload schemas.
   * The generated `jobDefinitions` metadata map omits validators and is unsuitable for registration. */
  definitions?: StaticJobDefinitionRegistry;
  /** Queue name used for scheduled job dispatch. */
  queueName?: string;
}>;

/** Options for starting worker execution and scheduling in one process. */
export type StartCombinedProcessOptions =
  & StartWorkerProcessOptions
  & StartSchedulerProcessOptions
  & Readonly<{
    /** App-owned seed marker consumed after registration, including later seed publications. */
    seedHandoff?: URL;
    /** Startup health monitor owned by generated glue. */
    health?: ChildHealthMonitor;
    /** Observe the runtime before awaiting its long-running listener. */
    onStarted?: (snapshot: () => ChildHealthSnapshot | Promise<ChildHealthSnapshot>) => void;
    /** Stop worker and scheduler when the owning process shuts down. */
    signal?: AbortSignal;
  }>;

/** Validate authored policy and explicit overrides before allocating runtime dependencies. */
async function loadDrainBudget(options: StartWorkerProcessOptions): Promise<WorkerDrainBudget> {
  const config = await loadWorkersConfig(Deno.env.get('NETSCRIPT_PROJECT_ROOT') ?? Deno.cwd());
  return resolveWorkerDrainBudget({
    drainTimeoutMs: options.drainTimeoutMs ?? config?.drainTimeoutMs,
    abortGracePeriodMs: options.abortGracePeriodMs ?? config?.abortGracePeriodMs,
  });
}

/** Start the plugin worker process. */
export async function startWorkerProcess(options: StartWorkerProcessOptions = {}): Promise<Worker> {
  const budget = await loadDrainBudget(options);
  const runtime = await createWorkersServiceRuntime();
  runtime.executionState.setMutationHook(createStreamMutationHook());
  const generated = await registerProjectJobs(runtime, options.definitions);
  const poolRegistry = options.registry ?? generated?.registry;
  const worker = new Worker({
    workerId: options.workerId ?? Deno.env.get('WORKER_ID') ?? crypto.randomUUID(),
    queueName: options.queueName ?? Deno.env.get('WORKERS_QUEUE') ?? 'jobs',
    concurrency: options.concurrency ?? resolveWorkersConcurrency(),
    registry: runtime.jobRegistry,
    executionState: runtime.executionState,
    taskExecutor: createDefaultTaskExecutor(),
    taskRegistry: runtime.taskRegistry,
    idempotency: runtime.idempotency,
    jobsDir: options.jobsDir ?? Deno.env.get('NETSCRIPT_JOBS_DIR') ?? './workers/jobs',
    workerPoolOptions: poolRegistry ? { registry: poolRegistry } : undefined,
    drainTimeoutMs: budget.totalMs,
    abortGracePeriodMs: budget.abortGracePeriodMs,
  });
  await worker.start();
  return worker;
}

/** Start the plugin scheduler process. */
export async function startSchedulerProcess(
  options: StartSchedulerProcessOptions = {},
): Promise<Scheduler> {
  const runtime = await createWorkersServiceRuntime();
  await registerProjectJobs(runtime, options.definitions);
  const scheduler = new Scheduler({
    queueName: options.queueName ?? Deno.env.get('WORKERS_QUEUE') ?? 'jobs',
    registry: runtime.jobRegistry,
    executionState: runtime.executionState,
  });
  await scheduler.start();
  return scheduler;
}

/** Start worker and scheduler in the same process. */
export async function startCombinedProcess(
  options: StartCombinedProcessOptions = {},
): Promise<Readonly<{ scheduler: Scheduler; worker: Worker }>> {
  const budget = await loadDrainBudget(options);
  const runtime = await createWorkersServiceRuntime();
  runtime.executionState.setMutationHook(createStreamMutationHook());
  const generated = await registerProjectJobs(runtime, options.definitions);
  options.health?.registryLoaded();
  await (await getKv()).get(['netscript', 'child-health', 'workers']);
  options.health?.dependenciesReady();
  const poolRegistry = options.registry ?? generated?.registry;
  const seedLifetime = new AbortController();
  const seedSignal = options.signal
    ? AbortSignal.any([options.signal, seedLifetime.signal])
    : seedLifetime.signal;
  let seedWatch: Promise<void> | undefined;

  const taskExecutor = createDefaultTaskExecutor();
  const scheduler = new Scheduler({
    queueName: options.queueName ?? Deno.env.get('WORKERS_QUEUE') ?? 'jobs',
    registry: runtime.jobRegistry,
    executionState: runtime.executionState,
  });
  const worker = new Worker({
    workerId: options.workerId ?? Deno.env.get('WORKER_ID') ?? crypto.randomUUID(),
    queueName: options.queueName ?? Deno.env.get('WORKERS_QUEUE') ?? 'jobs',
    concurrency: options.concurrency ?? resolveWorkersConcurrency(),
    registry: runtime.jobRegistry,
    executionState: runtime.executionState,
    taskExecutor,
    taskRegistry: runtime.taskRegistry,
    idempotency: runtime.idempotency,
    jobsDir: options.jobsDir ?? Deno.env.get('NETSCRIPT_JOBS_DIR') ?? './workers/jobs',
    workerPoolOptions: poolRegistry ? { registry: poolRegistry } : undefined,
    drainTimeoutMs: budget.totalMs,
    abortGracePeriodMs: budget.abortGracePeriodMs,
  });
  const runtimeHandle = Object.freeze({ scheduler, worker });
  const stop = () => {
    void Promise.all([worker.stop(), scheduler.stop()]).catch(() => options.health?.failed());
  };
  options.signal?.addEventListener('abort', stop, { once: true });
  try {
    if (options.seedHandoff) {
      const marker = options.seedHandoff;
      const kv = await getKv();
      const receiptKey = (seedId: string) => ['workers', 'seed-sample', seedId];
      const ready = Promise.withResolvers<void>();
      seedWatch = watchSeedSample(
        marker,
        {
          readRequest: () => readSeedSampleRequest(marker),
          accepted: async (seedId) => (await kv.get(receiptKey(seedId)))?.value === true,
          remember: (seedId) => kv.set(receiptKey(seedId), true),
          job: async (id) => {
            const job = await runtime.jobRegistry.get(id);
            const handler = poolRegistry?.get(id);
            return job
              ? {
                enabled: job.enabled,
                topic: job.topic,
                sample: Boolean(handler && Reflect.get(handler, 'scaffoldSample') === true),
              }
              : undefined;
          },
          enqueue: async (message) => {
            const queue = createQueue<JobMessage>(
              options.queueName ?? Deno.env.get('WORKERS_QUEUE') ?? 'jobs',
            );
            await queue.enqueue(message);
          },
        },
        seedSignal,
        ready.resolve,
      );
      // Startup validates existing intent; later optional observer failures are reported.
      void seedWatch.catch((error) => console.error('Seed handoff observer stopped.', error));
      await Promise.race([ready.promise, seedWatch]);
    }
    if (options.signal?.aborted) return runtimeHandle;
    await scheduler.start();
    options.onStarted?.(async () => {
      const health = await worker.readHealthStatus();
      return {
        ...health.childHealth,
        deadLetters: health.deadLetters,
        ...(health.settlement ? { settlement: health.settlement } : {}),
      };
    });
    if (options.signal?.aborted) return runtimeHandle;
    await worker.start();
    return runtimeHandle;
  } finally {
    seedLifetime.abort();
    options.signal?.removeEventListener('abort', stop);
    await Promise.all([worker.stop(), scheduler.stop()]);
    if (seedWatch) {
      await deadline(seedWatch.catch(() => {}), SEED_WATCH_SHUTDOWN_MS)
        .catch((error) =>
          console.error('Seed observer shutdown exceeded its drain budget.', error)
        );
    }
  }
}

export type {
  ChildFatalError,
  ChildHealthMonitor,
  ChildHealthSnapshot,
  ChildHealthState,
  ChildRestartHistory,
  ChildRestartHistoryPort,
} from '@netscript/plugin/health';
export type { GeneratedJobRegistryStatus } from '../src/runtime/generated-jobs.ts';
export type {
  ExecutionStatus,
  JobContext,
  JobDefinition,
  JobFailure,
  JobHandler,
  JobPayloadSchema,
  JobResult,
  JobSuccess,
  PublicStandardSchema,
  RegisterJobInput,
  RuntimePermissions,
  RuntimePermissionValue,
  StaticJobRegistry,
  TriggerType,
} from '@netscript/plugin-workers-core/runtime';
export type {
  WorkerIdempotencyClaim,
  WorkerIdempotencyInput,
  WorkerIdempotencyPort,
  WorkerIdempotencySource,
} from '@netscript/plugin-workers-core/stores';
export type {
  ScheduledJobInfo,
  Scheduler,
  Worker,
  WorkerHealthStatus,
  WorkerSettlementHealth,
  WorkerSettlementIncident,
} from '../worker/mod.ts';
