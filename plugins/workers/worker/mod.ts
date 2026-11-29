/**
 * Workers Plugin - Worker Module
 *
 * Exports the Scheduler and Worker implementations that use workers primitives.
 *
 * @module
 */

// ============================================================================
// SCHEDULER
// ============================================================================

export { type ScheduledJobInfo, Scheduler, type SchedulerOptions } from './scheduler.ts';
export type {
  JobContext,
  JobDefinition,
  JobHandler,
  JobMessage,
  JobResult,
  RuntimePermissions,
  RuntimePermissionValue,
  StaticJobRegistry,
  TaskDefinition,
  TaskExecutionOptions,
  TaskMessage,
  TaskStdin,
  TaskStdinJson,
} from '@netscript/plugin-workers-core/runtime';
export type {
  DeadLetterReason,
  EnqueueOptions,
  ListenOptions,
  MessageContext,
  MessageQueue,
  NackOptions,
} from '@netscript/queue';
export type {
  WorkerCronJob,
  WorkerCronScheduler,
  WorkerSchedulerExecutionState,
  WorkerSchedulerJobRegistry,
} from './scheduler.ts';

// ============================================================================
// WORKER
// ============================================================================

export { Worker } from './worker.ts';
export type {
  QueueTriggerConfig,
  WorkerCompleteExecutionOptions,
  WorkerCreateExecutionOptions,
  WorkerExecutionRecord,
  WorkerExecutionState,
  WorkerHealthStatus,
  WorkerJobRegistry,
  WorkerListenerFailureCause,
  WorkerOptions,
  WorkerPayloadSchema,
  WorkerSettlementHealth,
  WorkerSettlementIncident,
  WorkerTaskExecutor,
  WorkerTaskRegistry,
  WorkerTaskResult,
} from './worker.ts';
export type { WorkerPoolOptions } from './job-runner-pool.ts';

export type {
  ChildFatalError,
  ChildHealthMonitor,
  ChildHealthSnapshot,
  ChildHealthState,
  ChildRestartHistory,
  ChildRestartHistoryPort,
} from '@netscript/plugin/health';

export type {
  ExecutionStatus,
  JobFailure,
  JobPayloadSchema,
  JobSuccess,
  PublicStandardSchema,
  TriggerType,
} from '@netscript/plugin-workers-core/runtime';
export type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyInput,
  WorkerIdempotencyPort,
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
  WorkerIdempotencySource,
  WorkerSettlementQuarantineReason,
} from '@netscript/plugin-workers-core/stores';

export type { JobDeadLetterRecord, JobDeadLetterStorePort } from './job-dead-letters.ts';
export { JOB_DEAD_LETTER_NAMESPACE } from './job-dead-letters.ts';

export type { DeadLetterRecord, DeadLetterStorePort } from '@netscript/queue';
export type { JobRunnerClock } from '@netscript/plugin-workers-core/runtime';

export type {
  WorkerDrainClock,
  WorkerDrainOptions,
  WorkerLifecycleState,
} from '@netscript/plugin-workers-core/shutdown';
