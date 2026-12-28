import type { ChildHealthSnapshot } from '@netscript/plugin/health';
import type {
  WorkerDrainOptions,
  WorkerLifecycleState,
} from '@netscript/plugin-workers-core/shutdown';
import type { JobDeadLetterStorePort } from './job-dead-letters.ts';
import type { MessageContext, MessageQueue } from '@netscript/queue';
import type {
  JobDefinition,
  JobMessage,
  JobRunnerClock,
  TaskDefinition,
  TaskExecutionOptions,
  TaskMessage,
  TriggerType,
  WorkerIdempotencyPort,
} from '@netscript/plugin-workers-core/runtime';
import type { TracedMessageContext } from '@netscript/telemetry/instrumentation';
import type { Span } from '@netscript/telemetry/tracer';
import type { WorkerPool, WorkerPoolOptions } from './job-runner-pool.ts';
import type {
  WorkerListenerFailureCause,
  WorkerListenerSnapshot,
  WorkerListenerSupervisor,
} from './listener-supervisor.ts';

/** Structural validation schema accepted by worker queue triggers. */
export interface WorkerPayloadSchema {
  /** Parse and validate an incoming queue payload. */
  parse(value: unknown): unknown;
}

/** Job registry surface consumed by the worker process. */
export interface WorkerJobRegistry {
  /** Return a job definition by identifier. */
  get(jobId: string): Promise<JobDefinition | undefined>;
}

/** Task registry surface consumed by the worker process. */
export interface WorkerTaskRegistry {
  /** Return a task definition by identifier. */
  get(taskId: string): Promise<TaskDefinition | undefined>;
}

/** Execution record returned by the worker execution-state port. */
export interface WorkerExecutionRecord {
  /** Execution identifier. */
  readonly id: string;
}

/** Options for creating a worker execution record. */
export type WorkerCreateExecutionOptions = Readonly<{
  /** Execution id carried by the message; without it the state store creates one. */
  id?: string;
  /** Execution concept. */
  concept?: 'job' | 'task';
  /** Job or task identifier. */
  jobId: string;
  /** Total attempts, including the initial execution. */
  maxAttempts?: number;
  /** Topic associated with the execution. */
  topic: string;
  /** Trigger source (canonical {@link TriggerType} enum, not bare `string`). */
  triggeredBy: TriggerType;
  /** Optional execution payload. */
  payload?: Record<string, unknown>;
  /** Optional correlation identifier. */
  correlationId?: string;
  /** W3C traceparent header. */
  traceparent?: string;
  /** W3C tracestate header. */
  tracestate?: string;
}>;

/** Options for completing a worker execution record. */
export type WorkerCompleteExecutionOptions = Readonly<{
  /** Final execution status. */
  status: 'completed' | 'failed' | 'timeout' | 'cancelled' | 'quarantined';
  /** Process-style exit code. */
  exitCode?: number;
  /** Structured execution result. */
  result?: Record<string, unknown> | null;
  /** Failure message. */
  error?: string | null;
}>;

/** Execution-state surface consumed by the worker process. */
export interface WorkerExecutionState {
  /** Create an execution record. */
  create(options: WorkerCreateExecutionOptions): Promise<WorkerExecutionRecord>;
  /**
   * Give a run that never starts a failed result, unless it already has a final one. Without this
   * method the worker creates and completes the execution in separate writes.
   */
  refuse?(
    options: WorkerCreateExecutionOptions & Readonly<{ id: string }>,
    reason: string,
  ): Promise<WorkerExecutionRecord>;
  /** Mark an execution as running. */
  start(executionId: string): Promise<WorkerExecutionRecord | null>;
  /** Persist the latest progress for an execution. */
  progress(
    executionId: string,
    percent: number,
    message?: string,
  ): Promise<WorkerExecutionRecord | null>;
  /** Complete an execution record. */
  complete(
    executionId: string,
    options: WorkerCompleteExecutionOptions,
  ): Promise<WorkerExecutionRecord | null>;
}

/** Task executor surface consumed by the worker process. */
export interface WorkerTaskExecutor {
  /** Execute a task definition. */
  execute(task: TaskDefinition, options: TaskExecutionOptions): Promise<WorkerTaskResult>;
}

/** Task execution result surface consumed by the worker process. */
export type WorkerTaskResult = Readonly<{
  /** Runtime outcome, including terminal timeout or cancellation. */
  status?: string;
  /** Whether the task completed successfully. */
  success: boolean;
  /** Task duration in milliseconds. */
  duration: number;
  /** Process-style exit code. */
  exitCode?: number;
  /** Structured task result payload. */
  result?: Record<string, unknown> | null;
  /** Failure message. */
  error?: string | null;
  /** Captured standard output. */
  stdout?: string;
  /** Captured standard error. */
  stderr?: string;
}>;

/** Configuration for a queue that triggers a job when messages arrive. */
export interface QueueTriggerConfig {
  /** Queue name to listen to. */
  queueName: string;
  /** Job ID to trigger when messages arrive. */
  jobId: string;
  /** Optional schema for message validation. */
  schema?: WorkerPayloadSchema;
  /** Concurrency for this queue listener. */
  concurrency?: number;
}

/** Worker configuration options. */
export interface WorkerOptions extends WorkerDrainOptions {
  /** Worker identifier. */
  workerId: string;
  /** Queue name to consume from. */
  queueName?: string;
  /** Optional job queue; this worker owns and stops the supplied queue. */
  queue?: MessageQueue<JobMessage>;
  /** Durable terminal job storage; defaults to a namespaced KV store. */
  deadLetters?: JobDeadLetterStorePort;
  /** Optional task queue; this worker owns and stops the supplied queue. */
  taskQueue?: MessageQueue<TaskMessage>;
  /** Number of concurrent jobs to process. */
  concurrency?: number;
  /** Job registry instance. */
  registry: WorkerJobRegistry;
  /** Execution state instance. */
  executionState: WorkerExecutionState;
  /** Task executor instance. */
  taskExecutor: WorkerTaskExecutor;
  /** Task registry instance. */
  taskRegistry: WorkerTaskRegistry;
  /** Durable applied-keys store for consumer-side idempotency. */
  idempotency: WorkerIdempotencyPort;
  /** Base directory for job scripts. */
  jobsDir?: string;
  /** Additional queue triggers. */
  queueTriggers?: QueueTriggerConfig[];
  /** @deprecated Reserved for a future isolate pool; the in-process job runner ignores this URL. */
  workerUrl?: string;
  /** Options for in-process job handler resolution. */
  workerPoolOptions?: WorkerPoolOptions;
  /** Clock used for cancellable job retry waits. */
  retryClock?: JobRunnerClock;
  /** Maximum restarts per unhealthy burst (default 3); positive Infinity retries indefinitely. */
  listenerMaxRestarts?: number;
  /** Continuous running interval that replenishes the restart budget; default 60,000 ms. */
  listenerHealthyResetMs?: number;
  /** Initial listener restart backoff in milliseconds. */
  listenerInitialBackoffMs?: number;
  /** Maximum listener restart backoff in milliseconds. */
  listenerMaxBackoffMs?: number;
}

/** Job execution context tracked while the worker is stopping. */
export interface JobExecutionContext {
  /** Job identifier. */
  readonly jobId: string;
  /** Job topic. */
  readonly topic: string;
  /** Execution identifier. */
  readonly executionId: string;
  /** Execution start time. */
  readonly startTime: Date;
  /** Abort controller for the active job. */
  readonly abortController: AbortController;
  /** Parent span for tracing. */
  readonly span?: Span;
}

/** Internal result shape returned by worker job execution. */
export interface WorkerJobResult {
  /** Handler attempts, including the initial attempt. */
  readonly attempts?: number;
  /** Whether execution succeeded. */
  readonly success: boolean;
  /** Process-style exit code. */
  readonly exitCode?: number;
  /** Structured result payload. */
  readonly result?: Record<string, unknown>;
  /** Error message for failed execution. */
  readonly error?: string;
}

/** Context required by worker job dispatch helpers. */
export interface WorkerDispatchContext {
  /** Defaults to the canonical KV job store for direct dispatcher consumers. */
  readonly deadLetters?: JobDeadLetterStorePort;
  readonly queueName?: string;
  readonly workerId: string;
  /** Configured queue delivery concurrency, also reported on completed job spans. */
  readonly concurrency: number;
  readonly registry: WorkerJobRegistry;
  readonly executionState: WorkerExecutionState;
  readonly taskExecutor: WorkerTaskExecutor;
  readonly taskRegistry: WorkerTaskRegistry;
  readonly idempotency: WorkerIdempotencyPort;
  readonly workerPool: WorkerPool;
  readonly jobsDir: string;
  readonly activeJobs: Map<string, JobExecutionContext>;
  readonly workerSpan: Span | null;
  /** Clock used for cancellable job retry waits. */
  readonly retryClock?: JobRunnerClock;
  /** Shutdown signal also inherited by executions admitted while drain begins. */
  readonly shutdownSignal?: AbortSignal;
}

/** Context required by queue-consumer helpers. */
export interface WorkerQueueContext {
  readonly workerId: string;
  /** Transfer each newly started listener to its Worker before another initialization await. */
  readonly onListenerStarted?: (listener: WorkerListenerSupervisor) => void;
  readonly canConsume?: (delivery: MessageContext) => Promise<boolean>;
  readonly registry: WorkerJobRegistry;
  readonly queueTriggers: readonly QueueTriggerConfig[];
  readonly triggerQueues: MessageQueue<unknown>[];
  readonly abortController: AbortController | null;
  readonly taskQueue?: MessageQueue<TaskMessage>;
  readonly processJob: (
    message: JobMessage,
    queueContext?: MessageContext,
    context?: TracedMessageContext,
  ) => Promise<void>;
  setTaskQueue(queue: MessageQueue<TaskMessage> | null): void;
  reportListenerFailure(name: string, error: unknown, snapshot: WorkerListenerSnapshot): void;
  listenerMaxRestarts: number;
  listenerHealthyResetMs: number;
  listenerInitialBackoffMs: number;
  listenerMaxBackoffMs: number;
}

/** Resolve explicitly configured worker queue triggers without retaining caller-owned state. */
export function resolveWorkerQueueTriggers(
  queueTriggers: readonly QueueTriggerConfig[] | undefined,
): readonly QueueTriggerConfig[] {
  return Object.freeze([...(queueTriggers ?? [])]);
}

/** Operator-visible summary of the most recent post-effect settlement incident. */
export interface WorkerSettlementIncident {
  /** ISO timestamp when the incident was recorded. */
  readonly timestamp: string;
  /** Runtime concept affected (`job` or `task`). */
  readonly concept: 'job' | 'task';
  /** Job or task identifier. */
  readonly targetId: string;
  /** Execution record identifier, if created. */
  readonly executionId?: string;
  /** Namespaced idempotency key for the affected delivery. */
  readonly idempotencyKey: string;
  /** Settlement phase where the incident occurred. */
  readonly phase: 'execution_complete' | 'mark_applied' | 'quarantine';
  /** Failure classification or recovery outcome. */
  readonly failureClass: string;
  /** Redacted error or recovery detail. */
  readonly message: string;
}

/** In-process, KV-independent health counters for post-effect settlement recovery. */
export interface WorkerSettlementHealth {
  /** Active in-process "effect applied, not persisted" latches awaiting settlement/quarantine. */
  readonly unpersistedEffectLatches: number;
  /** Cumulative count of post-effect quarantine-write failures (independent of KV). */
  readonly quarantineWriteFailures: number;
  /** Cumulative count of deliveries durably quarantined after unconfirmed markApplied. */
  readonly quarantinedDeliveries: number;
  /** Cumulative count of stranded running executions repaired to completed on redelivery. */
  readonly repairedCompletions: number;
  /** Most recent post-effect settlement incident, if any. */
  readonly lastIncident?: WorkerSettlementIncident;
}

/** Health snapshot for a worker runtime. */
export interface WorkerHealthStatus {
  /** Lifecycle of this worker instance. */
  readonly lifecycle: WorkerLifecycleState;
  /** Durable job dead-letter sample, populated by readHealthStatus(). */
  readonly deadLetters?: Readonly<{ available: boolean; depth: number | null }>;
  /** KV-independent post-effect settlement recovery counters and active latch count. */
  readonly settlement?: WorkerSettlementHealth;
  /** Aggregate worker health state. */
  readonly status: 'healthy' | 'degraded';
  /** Shared child health contract for the background health route. */
  readonly childHealth: ChildHealthSnapshot;
  /** Queue listener health snapshots. */
  readonly listeners: readonly {
    /** Listener name. */
    readonly name: string;
    /** Listener lifecycle status. */
    readonly status: 'idle' | 'running' | 'paused' | 'restarting' | 'failed' | 'stopped';
    /** Whether the listener is healthy. */
    readonly healthy: boolean;
    /** Cumulative restart attempts for this listener instance. */
    readonly restartCount: number;
    /** Restart attempts charged since the last healthy running interval. */
    readonly restartBudgetUsed: number;
    /** Redacted cause of the most recent failure, retained as incident history on recovery. */
    readonly failureCause?: WorkerListenerFailureCause;
    /** Last listener failure message. */
    readonly lastError?: string;
  }[];
}
