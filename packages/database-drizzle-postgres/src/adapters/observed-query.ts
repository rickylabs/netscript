import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { PostgresErrors, PostgresErrorSite } from '../domain/errors.ts';
import type { PostgresClientPort, PostgresPoolPort } from '../ports/pool.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and error sanitization. */
export interface DrizzleDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly adopted?: boolean;
  readonly rlsActive: boolean;
  readonly txDepth: number;
  readonly inTransaction?: boolean;
  readonly signal?: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  readonly allowPipeline?: boolean;
  readonly allowParallel?: boolean;
  readonly pool?: PostgresPoolPort;
  readonly errors: PostgresErrors;
  readonly onInFlightDelta?: (delta: number) => void;
  assertActive(): void;
  runNested<T>(work: () => Promise<T>): Promise<T>;
}

/** Per-dispatch guard for non-transactional `space.parallel(...)` execution over a pool. */
export interface ParallelDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly adopted?: boolean;
  readonly signal?: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  readonly errors: PostgresErrors;
  readonly onInFlightDelta?: (delta: number) => void;
  assertActive(): void;
}

/** Where a query of this guard failed. */
export function querySite(guard: DrizzleDispatchGuard | ParallelDispatchGuard): PostgresErrorSite {
  return {
    phase: 'query',
    space: guard.space,
    rlsContext: 'rlsActive' in guard && guard.rlsActive,
    signal: guard.signal,
  };
}

/**
 * Run a query in its span. Without telemetry, or without a name for the query, only run it.
 *
 * It rejects with an error that `errors.translate()` still has to see. The span ends before that,
 * so it has the class of the default error and leaves out the time of `mapError`.
 */
export function observedQuery<T>(
  client: PostgresClientPort | undefined,
  guard: DrizzleDispatchGuard,
  query: DbQueryContext,
  statement: string | undefined,
  exec: () => PromiseLike<T>,
): PromiseLike<T> {
  const { operationName, rlsActive, txDepth, telemetry, errors } = guard;
  const scope = { rlsActive, txDepth, statement, dialect: 'postgres' } as const;
  if (telemetry?.operation) {
    // The binding of a connection takes one query at a time, and a caller can send several.
    const name = telemetry.operation(query.space, query.operation, query.collection);
    if (!name) return exec();
    return telemetry.observe(name, scope, async () => {
      try {
        return await exec();
      } catch (error) {
        throw errors.record(error, querySite(guard));
      }
    });
  }
  return operationName && client ? client.runInstrumented(operationName, scope, exec) : exec();
}
