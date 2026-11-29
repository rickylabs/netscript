/**
 * @module @netscript/plugin-workers-core/ports
 *
 * Consumed contracts for worker dispatch, scheduling, and storage.
 */

export type { JobStoragePort } from './job-storage-port.ts';
export type { SchedulerPort } from './scheduler-port.ts';
export type { WorkerPort } from './worker-port.ts';
export type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyInput,
  WorkerIdempotencyPort,
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
  WorkerIdempotencySource,
  WorkerSettlementQuarantineReason,
} from './worker-idempotency-port.ts';
