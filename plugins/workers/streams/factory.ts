/**
 * Client-side StreamDB factory for the Workers plugin.
 *
 * Returns a TanStack DB-backed `StreamDB` with typed `.collections` for
 * worker executions and jobs. Connect it to the Aspire-discovered durable streams
 * service via `@durable-streams/state`.
 *
 * @module
 */

import { createStreamDB } from '@durable-streams/state/db';
import type { HeadersRecord, MaybePromise } from '@durable-streams/client';
export type { HeadersRecord, MaybePromise };
import {
  buildStreamUrl,
  createStreamReadFetch,
  getStreamsAuth,
  type StreamCollection,
} from '@netscript/plugin-streams-core';
import { type WorkerExecution, type WorkerJob, workersStreamSchema } from './schema.ts';

export type { WorkerExecution, WorkerJob };

/** Browser-facing StreamDB surface returned by the workers stream factory. */
export type WorkersStreamDB = Readonly<{
  /** Live collection handles keyed by workers stream entity name. */
  readonly collections: Readonly<{
    /** Worker execution collection handle. */
    readonly execution: StreamCollection<WorkerExecution>;
    /** Worker job collection handle. */
    readonly job: StreamCollection<WorkerJob>;
  }>;
}>;

/**
 * Create a TanStack DB-backed StreamDB for worker execution and job entities.
 *
 * The returned `StreamDB` has `.collections.execution` and `.collections.job`
 * which are live TanStack DB `Collection` instances.  Use them with
 * `useLiveQuery` from `@tanstack/react-db`.
 *
 * @example
 * ```ts
 * import { createWorkersStreamDB } from '@netscript/plugin-workers/streams';
 * import { useLiveQuery } from '@tanstack/react-db';
 *
 * declare const streamsServiceUrl: string;
 *
 * const workersDb = createWorkersStreamDB({ baseUrl: streamsServiceUrl });
 *
 * // Call inside a React component or custom hook.
 * function useWorkersRows() {
 *   const result = useLiveQuery((q) => q.from({ item: workersDb.collections.execution }));
 *   const entityStates = result.data.map((item) => item.status);
 *   return { rows: result.data, state: result.state, status: result.status, entityStates };
 * }
 * void useWorkersRows;
 * ```
 */
export function createWorkersStreamDB(
  options: {
    baseUrl?: string;
    /** Explicit reader headers replace ambient auth; native callbacks resolve per request. */
    headers?: HeadersRecord;
    /** Sends every read; defaults to `globalThis.fetch`. A redirect ends the read without a retry. */
    fetch?: typeof globalThis.fetch;
  } = {},
): WorkersStreamDB {
  return createStreamDB({
    streamOptions: {
      url: buildStreamUrl('/workers/executions', options.baseUrl),
      contentType: 'application/json',
      headers: options.headers === undefined ? getStreamsAuth() : options.headers,
      fetch: createStreamReadFetch(options.fetch),
    },
    state: workersStreamSchema,
  });
}
