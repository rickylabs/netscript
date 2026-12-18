// A real Drizzle session per callback. Builders, prepared statements, extracted executors
// and Effects all end up at this dispatch function, including on a later execution.
import { type Query } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { PreparedQueryConfig } from 'drizzle-orm/pg-core/session';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { PgEffectPreparedQuery, PgEffectSession } from 'drizzle-orm/pg-core/effect/session';
import { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import type { EffectPgQueryEffectHKT } from 'drizzle-orm/effect-postgres/session';
import { Effect } from 'effect';

export type Dispatch = (
  sql: string,
  params: unknown[],
  arrays: boolean,
  signal?: AbortSignal,
) => Promise<unknown[]>;

export function promiseDatabase(send: Dispatch) {
  return drizzle(async (text, params, method) => ({
    rows: await send(text, params, method === 'all'),
  }));
}

class Session extends PgEffectSession<EffectPgQueryEffectHKT> {
  readonly #send: Dispatch;
  constructor(dialect: PgDialect, send: Dispatch) {
    super(dialect);
    this.#send = send;
  }
  prepareQuery<T extends PreparedQueryConfig>(
    query: Query,
    mode: 'arrays' | 'objects' | 'raw' | 'call',
    _name: string | boolean,
    mapper?: (rows: unknown[]) => unknown,
  ) {
    return new PgEffectPreparedQuery<T, EffectPgQueryEffectHKT>(
      (params = []) =>
        Effect.tryPromise({
          try: async (signal) => {
            const rows = await this.#send(query.sql, params, mode === 'arrays', signal);
            return mode === 'raw' ? { rows } : rows;
          },
          catch: (error) => error,
        }),
      query,
      mapper,
      mode,
      { logQuery: () => Effect.void },
      false,
    );
  }
  transaction(): never {
    throw new Error('use the transaction port');
  }
}
export function effectDatabase(send: Dispatch) {
  const dialect = new PgDialect();
  return new EffectPgDatabase(dialect, new Session(dialect, send), {});
}
