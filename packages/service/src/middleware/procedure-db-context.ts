/**
 * Procedure-scoped `DbExecutionContext` binding for `@netscript/service`.
 *
 * Bridges verified oRPC principals into `@netscript/database/runtime`'s ALS
 * identity scope with explicit re-entrancy and async-iterator detachment rules.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '@netscript/database/contracts';
import { currentDbExecutionContext, withDbExecutionContext } from '@netscript/database/runtime';
import type { Principal } from '../auth/types.ts';
import type { DbExecutionContextResolver } from '../types.ts';

/** Outcome of executing a procedure call under optional `DbExecutionContext` binding. */
export interface ProcedureDbContextExecution<T> {
  /** Procedure return value or async iterator. */
  readonly result: T;
  /**
   * Snapshot captured immediately outside `withDbExecutionContext`, used to detach
   * streaming async iterators when no `ServiceLifecycleTracker` is active.
   */
  readonly detachOutside?: <R>(fn: () => R) => R;
}

/**
 * Resolve and bind `DbExecutionContext` around one procedure invocation.
 *
 * - Skips binding when no resolver is configured, no verified principal exists,
 *   or the resolver returns `undefined`.
 * - Reuses an already-active ambient `DbExecutionContext` only when `tenantId`
 *   and `actorId` match identically; fails closed with `db.tx.context_mismatch`
 *   on any identity mismatch.
 * - Captures an outer `AsyncLocalStorage.snapshot()` whenever a new scope is
 *   entered so async-iterator outputs detach cleanly from the request binding.
 */
export async function runWithProcedureDbContext<T>(
  resolver: DbExecutionContextResolver | undefined,
  input: Readonly<{
    principal?: Principal;
    requestId: string;
    routePath: readonly string[];
  }>,
  work: () => Promise<T>,
): Promise<ProcedureDbContextExecution<T>> {
  if (!resolver || !input.principal) {
    return { result: await work() };
  }
  const dbCtx = await resolver(input.principal, {
    requestId: input.requestId,
    routePath: input.routePath,
  });
  if (dbCtx === undefined) {
    return { result: await work() };
  }
  const active = currentDbExecutionContext();
  if (active !== undefined) {
    if (active.tenantId === dbCtx.tenantId && active.actorId === dbCtx.actorId) {
      return { result: await work() };
    }
    throw new DbError('db.tx.context_mismatch');
  }
  const detachOutside = AsyncLocalStorage.snapshot();
  const result = await withDbExecutionContext(dbCtx, work);
  return { result, detachOutside };
}
