import { withEventMeta } from '@orpc/server';
import type { ExecutionRecord } from '@netscript/plugin-workers-core/state';
import { DEFAULT_TOPIC, SSEEventTypes } from '@netscript/plugin-workers-core/runtime';
import {
  type ExecutionRecordResponse,
  ExecutionRecordResponseSchema,
  JobDefinitionResponseSchema,
  TaskDefinitionResponseSchema,
} from '@netscript/plugin-workers-core/contracts/v1';
import { getWorkersRuntime, router, type WorkersHandlers } from './router-context.ts';

/** Longest silence on an open stream: proxies close a connection that sends nothing. */
const HEARTBEAT_INTERVAL_MS = 30_000;
const RETRY_MS = 5000;
/** Executions whose last sent state an open stream remembers. */
const MAX_REPORTED_EXECUTIONS = 10_000;

export const subscribeHandlers: WorkersHandlers<'subscribe' | 'listTopics'> = {
  subscribe: router.subscribe.handler(async function* (
    { input, lastEventId, signal, context },
  ) {
    const { executionState: execState, jobRegistry, taskRegistry } = getWorkersRuntime(context);
    let eventId = lastEventId ? parseInt(lastEventId, 10) : 0;
    const topicFilter = input?.topic;
    const jobIdFilter = input?.jobId;
    const concept = input?.concept || 'job';
    const matchesTopic = (entry: { readonly topic?: string }) =>
      !topicFilter || (entry.topic || DEFAULT_TOPIC) === topicFilter;
    const message = (type: string, data: unknown, id?: string) =>
      withEventMeta(
        { type, data, timestamp: new Date().toISOString(), ...(id === undefined ? {} : { id }) },
        { id: String(++eventId), retry: RETRY_MS },
      );

    yield message(SSEEventTypes.heartbeat, {
      connected: true,
      topic: topicFilter || 'all',
      concept,
    });

    if (signal?.aborted) return;
    // The watch is active before the snapshots are read, so no change falls between them.
    const changes = await execState.watchExecutions({ signal });
    try {
      if (signal?.aborted) return;
      if (concept === 'task') {
        const tasks = (await taskRegistry.list()).filter(matchesTopic);
        yield message(SSEEventTypes.tasks, {
          tasks: tasks.map((task) => TaskDefinitionResponseSchema.parse(task)),
        });
      } else {
        const jobs = (await jobRegistry.list()).filter(matchesTopic);
        yield message(SSEEventTypes.jobs, {
          jobs: jobs.map((job) => JobDefinitionResponseSchema.parse(job)),
        });
      }

      let executions = topicFilter
        ? await execState.listByTopic(topicFilter, { limit: 100, concept })
        : await execState.listAll({ limit: 100, concept });
      if (jobIdFilter) executions = executions.filter((e) => e.jobId === jobIdFilter);
      const snapshot = executions.map(toResponse);
      // The last state that this subscriber has received of each execution. It holds back a state
      // that is already known, and the removal of an execution that the filters have left out.
      const reported = new Map<string, string>();
      for (const execution of snapshot) {
        reported.set(execution.executionId, await fingerprint(execution));
      }
      yield message(SSEEventTypes.executions, { executions: snapshot });

      let sentAt = Date.now();
      let next = changes.next();
      while (true) {
        const result = await settledWithin(next, sentAt + HEARTBEAT_INTERVAL_MS - Date.now());
        if (!result) {
          yield message(SSEEventTypes.heartbeat, { timestamp: new Date().toISOString() });
          sentAt = Date.now();
          continue;
        }
        if (result.done) return;

        const change = result.value;
        if (change.type === 'deleted') {
          if (reported.delete(change.executionId)) {
            yield message(
              SSEEventTypes.executionDeleted,
              { id: change.executionId },
              change.executionId,
            );
            sentAt = Date.now();
          }
        } else if (
          change.execution.concept === concept && matchesTopic(change.execution) &&
          (!jobIdFilter || change.execution.jobId === jobIdFilter)
        ) {
          const execution = toResponse(change.execution);
          const state = await fingerprint(execution);
          const known = reported.get(change.executionId) === state;
          // The most recent execution goes last, so the limit drops the one without news for longest.
          reported.delete(change.executionId);
          reported.set(change.executionId, state);
          if (reported.size > MAX_REPORTED_EXECUTIONS) {
            reported.delete(reported.keys().next().value!);
          }
          if (!known) {
            yield message(SSEEventTypes.executionUpdated, execution, change.executionId);
            sentAt = Date.now();
          }
        }
        next = changes.next();
      }
    } finally {
      await changes.return();
    }
  }),

  listTopics: router.listTopics.handler(async ({ context }) => {
    const { executionState: execState, jobRegistry } = getWorkersRuntime(context);

    const allJobs = await jobRegistry.list();
    const allExecutions = await execState.listAll({ limit: 1000 });

    const topicStats = new Map<string, { jobCount: number; executionCount: number }>();

    for (const job of allJobs) {
      const topic = job.topic || DEFAULT_TOPIC;
      const stats = topicStats.get(topic) || { jobCount: 0, executionCount: 0 };
      stats.jobCount++;
      topicStats.set(topic, stats);
    }

    for (const exec of allExecutions) {
      const topic = exec.topic || DEFAULT_TOPIC;
      const stats = topicStats.get(topic) || { jobCount: 0, executionCount: 0 };
      stats.executionCount++;
      topicStats.set(topic, stats);
    }

    const topics = Array.from(topicStats.entries()).map(([topic, stats]) => ({
      topic,
      jobCount: stats.jobCount,
      executionCount: stats.executionCount,
    }));

    return { topics };
  }),
};

/** The shape of an execution in the list and get routes. */
function toResponse(execution: ExecutionRecord): ExecutionRecordResponse {
  return ExecutionRecordResponseSchema.parse({ ...execution, executionId: execution.id });
}

/** Short stand-in for a sent state: a result can be large, and many executions are remembered. */
async function fingerprint(execution: ExecutionRecordResponse): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(execution));
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toBase64();
}

/** Waits for `read`, or returns `undefined` after `ms`. The read itself stays pending. */
async function settledWithin<T>(read: Promise<T>, ms: number): Promise<T | undefined> {
  const idle = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => idle.resolve(undefined), Math.max(0, ms));
  try {
    return await Promise.race([read, idle.promise]);
  } finally {
    clearTimeout(timer);
  }
}
