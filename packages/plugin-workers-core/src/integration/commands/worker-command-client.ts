import type { JobTriggerOutput, TaskTriggerOutput } from '../../contracts/v1/mod.ts';
import type { WorkerCommandClientPort } from './worker-command-sink.ts';
import { type CommandJson, CommandRelayError } from '@netscript/service/commands/relay';

/** Trigger input shared by the job and task operations of the workers contract. */
export type WorkerTriggerRequest = Readonly<{
  /** Job or task id. */
  id: string;
  /** Payload checked by the worker definition. */
  payload?: Record<string, unknown>;
  /** Key that makes a repeated delivery the same run. */
  idempotencyKey?: string;
  /** Correlation identity of the command. */
  correlationId?: string;
  /** W3C producer parent. */
  traceparent?: string;
  /** W3C producer state. */
  tracestate?: string;
}>;

/** Call options of a service client: the signal travels in the call context. */
export type WorkerTriggerCallOptions = Readonly<{ context: { signal?: AbortSignal } }>;

/** The two operations used from a typed service client of the workers contract. */
export interface WorkerTriggerClient {
  /** Trigger a job. */
  triggerJob(
    input: WorkerTriggerRequest,
    options?: WorkerTriggerCallOptions,
  ): Promise<JobTriggerOutput>;
  /** Trigger a task. */
  triggerTask(
    input: WorkerTriggerRequest,
    options?: WorkerTriggerCallOptions,
  ): Promise<TaskTriggerOutput>;
}

/**
 * Connect a typed service client of the workers contract to {@link createWorkerCommandOutboxSink}.
 *
 * The dedupe key of the command becomes the idempotency key of the trigger, so a command that the
 * relay sends twice gives one run. The acceptance time arrives as a `Date`.
 *
 * @example
 * ```ts
 * import {
 *   createWorkerCommandClient,
 *   createWorkerCommandOutboxSink,
 *   type WorkerCommandTarget,
 *   type WorkerTriggerClient,
 * } from '@netscript/plugin-workers-core/integration/commands';
 *
 * declare const client: WorkerTriggerClient; // createServiceClient(...) of @netscript/sdk/client
 * declare const targets: ReadonlyMap<string, WorkerCommandTarget>;
 * const sink = createWorkerCommandOutboxSink({
 *   id: 'workers',
 *   targets,
 *   workers: createWorkerCommandClient(client),
 * });
 * ```
 */
export function createWorkerCommandClient(client: WorkerTriggerClient): WorkerCommandClientPort {
  return Object.freeze<WorkerCommandClientPort>({
    async triggerJob({ jobId, payload, ...metadata }, signal) {
      const receipt = await client.triggerJob(
        { id: jobId, ...triggerPayload(payload), ...metadata },
        { context: { signal } },
      );
      return {
        jobId: receipt.jobId,
        runId: receipt.runId,
        acceptedAt: new Date(receipt.acceptedAt),
      };
    },
    async triggerTask({ taskId, payload, ...metadata }, signal) {
      const receipt = await client.triggerTask(
        { id: taskId, ...triggerPayload(payload), ...metadata },
        { context: { signal } },
      );
      return {
        taskId: receipt.taskId,
        runId: receipt.runId,
        acceptedAt: new Date(receipt.acceptedAt),
      };
    },
  });
}

/** Worker payloads are objects. `null` is how a command without payload is stored. */
function triggerPayload(payload: CommandJson): { payload?: Record<string, unknown> } {
  if (payload === null) return {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new CommandRelayError('rejected');
  }
  return { payload: { ...payload } };
}
