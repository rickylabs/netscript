/**
 * Client-side StreamDB factory for the Auth plugin.
 *
 * Returns a TanStack DB-backed `StreamDB` with a typed `.collections.authSession`
 * collection. Connect to the durable streams server via `@durable-streams/state`.
 *
 * @module
 */

import { createStreamDB } from '@durable-streams/state/db';
import {
  buildStreamUrl,
  createStreamReadFetch,
  getStreamsAuth,
  type StreamCollection,
} from '@netscript/plugin-streams-core';
import { type AuthSession, authStreamSchema } from './schema.ts';

export type { AuthSession };

/** StreamDB instance returned by the auth StreamDB factory. */
export interface AuthStreamDB {
  /** TanStack DB collections keyed by auth stream entity name. */
  readonly collections: {
    /** Auth session collection created by the durable streams client. */
    readonly authSession: StreamCollection<AuthSession>;
  };
  /** Connect and preload stream state into the collections. */
  preload(): Promise<void>;
  /** Close the underlying stream connection. */
  close(): void;
}

/**
 * Create a TanStack DB-backed StreamDB for auth session entities.
 *
 * @example
 * ```ts
 * import { createAuthStreamDB } from '@netscript/plugin-auth/streams';
 * import { useLiveQuery } from '@tanstack/react-db';
 *
 * declare const streamsServiceUrl: string;
 *
 * const authDb = createAuthStreamDB({ baseUrl: streamsServiceUrl });
 *
 * // Call inside a React component or custom hook.
 * function useAuthRows() {
 *   const result = useLiveQuery((q) => q.from({ item: authDb.collections.authSession }));
 *   const entityStates = result.data.map((item) => item.state);
 *   return { rows: result.data, state: result.state, status: result.status, entityStates };
 * }
 * void useAuthRows;
 * ```
 */
export function createAuthStreamDB(
  options: {
    baseUrl?: string;
    /** Sends every read; defaults to `globalThis.fetch`. A redirect ends the read without a retry. */
    fetch?: typeof globalThis.fetch;
  } = {},
): AuthStreamDB {
  const streamDb = createStreamDB({
    streamOptions: {
      url: buildStreamUrl('/auth/sessions', options.baseUrl),
      contentType: 'application/json',
      headers: getStreamsAuth(),
      fetch: createStreamReadFetch(options.fetch),
    },
    state: authStreamSchema,
  });
  return {
    collections: {
      authSession: streamDb.collections.authSession,
    },
    preload: () => streamDb.preload(),
    close: () => streamDb.close(),
  };
}
