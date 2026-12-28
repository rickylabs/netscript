import { withEventMeta } from '@orpc/server';
import { DEFAULT_TOPIC, SSEEventTypes } from '@netscript/plugin-workers-core/runtime';
import { getWorkersRuntime, router, type WorkersHandlers } from './router-context.ts';

/** Longest silence on an open stream: proxies close a connection that sends nothing. */
const HEARTBEAT_INTERVAL_MS = 30_000;
const RETRY_MS = 5000;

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

    // The watch is active before the snapshots are read, so no change falls between them.
    const changes = await execState.watchExecutions({ signal });
    try {
      if (concept === 'task') {
        const tasks = (await taskRegistry.list()).filter(matchesTopic);
        yield message(SSEEventTypes.tasks, { tasks: tasks.map(withoutPayloadSchema) });
      } else {
        const jobs = (await jobRegistry.list()).filter(matchesTopic);
        yield message(SSEEventTypes.jobs, { jobs: jobs.map(withoutPayloadSchema) });
      }

      let executions = topicFilter
        ? await execState.listByTopic(topicFilter, { limit: 100, concept })
        : await execState.listAll({ limit: 100, concept });
      if (jobIdFilter) executions = executions.filter((e) => e.jobId === jobIdFilter);
      yield message(SSEEventTypes.executions, { executions });

      // A deleted record can no longer be matched against the filters, so the stream reports
      // only the removal of executions that this subscriber has received.
      const reported = new Set(executions.map((execution) => execution.id));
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
          reported.add(change.executionId);
          yield message(SSEEventTypes.executionUpdated, change.execution, change.executionId);
          sentAt = Date.now();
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

/** The validator of a payload is a runtime object of the service, not a part of the definition. */
function withoutPayloadSchema<T extends object>(definition: T): Omit<T, 'payloadSchema'> {
  const { payloadSchema: _payloadSchema, ...rest } = definition as T & { payloadSchema?: unknown };
  return rest;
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
