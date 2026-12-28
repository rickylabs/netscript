import type { JobTriggerOutput, TaskTriggerOutput } from '../../contracts/v1/mod.ts';
import { workerCommandFailure } from './worker-command-failure.ts';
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
 * relay sends twice gives one run. Only an answer with `triggered: true` and a valid acceptance time
 * counts as accepted; the time arrives as a `Date`.
 *
 * An error becomes one of the failure classes of the relay. HTTP 400 and 422 are `rejected`, 401 and
 * 403 are `misconfigured`, and 404, 429 and the declared `SERVICE_UNAVAILABLE` of the workers API
 * are `unavailable`. After any other error, such as a timeout or a lost connection, nobody knows
 * whether the API took the command: the relay keeps it and sends it again under the same key. The
 * text of an error never reaches the relay.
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
      const input = { id: jobId, ...triggerPayload(payload), ...metadata };
      const answer = await call(() => client.triggerJob(input, { context: { signal } }));
      return { jobId: answer.jobId, ...acceptance(answer) };
    },
    async triggerTask({ taskId, payload, ...metadata }, signal) {
      const input = { id: taskId, ...triggerPayload(payload), ...metadata };
      const answer = await call(() => client.triggerTask(input, { context: { signal } }));
      return { taskId: answer.taskId, ...acceptance(answer) };
    },
  });
}

async function call<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    throw workerCommandFailure(error);
  }
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Read the acceptance of an answer. Anything but a full receipt leaves the command unsettled. */
function acceptance(
  answer: Pick<JobTriggerOutput, 'triggered' | 'runId' | 'acceptedAt'>,
): Readonly<{ runId: string; acceptedAt: Date }> {
  const { triggered, runId, acceptedAt } = answer;
  const at = typeof acceptedAt === 'string' && ISO_DATE_TIME.test(acceptedAt)
    ? new Date(acceptedAt)
    : undefined;
  if (
    triggered !== true || typeof runId !== 'string' || !runId.trim() || !at || Number.isNaN(+at)
  ) {
    throw new CommandRelayError('invalid_response');
  }
  return { runId, acceptedAt: at };
}

/** Worker payloads are objects. `null` is how a command without payload is stored. */
function triggerPayload(payload: CommandJson): { payload?: Record<string, unknown> } {
  if (payload === null) return {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new CommandRelayError('rejected');
  }
  return { payload: { ...payload } };
}
