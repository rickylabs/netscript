import type { DbDriverErrorMapper } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import {
  markPostgresDriverError,
  resolvePostgresBoundary,
} from '../domain/error-boundary.ts';
import type { PostgresClientPort, PostgresPoolPort } from '../ports/pool.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and error sanitization. */
export interface DrizzleDispatchGuard {
  readonly target: string;
  readonly space: string;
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
  readonly mapError?: DbDriverErrorMapper;
  readonly onInFlightDelta?: (delta: number) => void;
  assertActive(): void;
  runNested<T>(work: () => Promise<T>): Promise<T>;
}

/** Per-dispatch guard for non-transactional `space.parallel(...)` execution over a pool. */
export interface ParallelDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly signal?: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  readonly mapError?: DbDriverErrorMapper;
  readonly onInFlightDelta?: (delta: number) => void;
  assertActive(): void;
}

/** Run a query in its span. Without telemetry, or without a name for the query, only run it. */
export function observedQuery<T>(
  client: PostgresClientPort | undefined,
  guard: Pick<
    DrizzleDispatchGuard,
    'operationName' | 'rlsActive' | 'txDepth' | 'telemetry' | 'mapError'
  >,
  query: DbQueryContext,
  statement: string | undefined,
  exec: () => PromiseLike<T>,
): PromiseLike<T> {
  const { operationName, rlsActive, txDepth, telemetry, mapError } = guard;
  const scope = { rlsActive, txDepth, statement, dialect: 'postgres' } as const;
  if (telemetry?.operation) {
    // The binding of a connection takes one query at a time, and a caller can send several.
    const name = telemetry.operation(query.space, query.operation, query.collection);
    if (!name) return exec();
    let customError: { readonly error: unknown } | undefined;
    return telemetry.observe(name, scope, async () => {
      try {
        return await exec();
      } catch (error) {
        markPostgresDriverError(error);
        const outcome = resolvePostgresBoundary(error, {
          target: query.target,
          space: query.space,
          rlsContext: rlsActive,
          phase: 'query',
          mapError,
        });
        if (outcome.thrown !== outcome.defaultError) {
          customError = { error: outcome.thrown };
        }
        // The span always records the bounded DbError code, never raw or application text.
        throw outcome.defaultError;
      }
    }).catch((error) => {
      if (customError !== undefined) throw customError.error;
      throw error;
    });
  }
  return operationName && client ? client.runInstrumented(operationName, scope, exec) : exec();
}
