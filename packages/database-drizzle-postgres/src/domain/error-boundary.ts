import {
  type DbDriverErrorMapper,
  DbError,
  type DbErrorBoundaryContext,
  type DbErrorCode,
  type DbErrorPhase,
} from '@netscript/database/contracts';
import { DRIZZLE_CONNECTION_LOST } from './error-codes.ts';
import { mapPostgresError } from './errors.ts';

const driverErrors = new WeakSet<object>();
const translatedErrors = new WeakSet<object>();
const resolvedDefaultByThrown = new WeakMap<object, DbError>();

function readProp(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

/** True when `value` is a Drizzle query error wrapper (`DrizzleQueryError`). */
export function isDrizzleQueryError(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return readProp(value, 'name') === 'DrizzleQueryError';
}

/** Mark a raw error thrown directly by a PostgreSQL driver, pool, or socket operation. */
export function markPostgresDriverError(error: unknown): void {
  if (typeof error === 'object' && error !== null) {
    driverErrors.add(error);
  }
}

function hasDrizzleConnectionLostMark(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  try {
    return DRIZZLE_CONNECTION_LOST in value;
  } catch {
    return false;
  }
}

function unwrapDrizzleWrapper(error: unknown): {
  readonly wrapped: boolean;
  readonly leaf: unknown;
} {
  let current: unknown = error;
  let wrapped = false;
  for (let hops = 0; hops < 4 && isDrizzleQueryError(current); hops++) {
    wrapped = true;
    const next = readProp(current, 'cause');
    if (next === undefined || next === null || next === current) break;
    current = next;
  }
  return { wrapped, leaf: current };
}

function isThenable(value: unknown): boolean {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return false;
  }
  try {
    return typeof Reflect.get(value, 'then') === 'function';
  } catch {
    return true;
  }
}

/** Context supplied to the single PostgreSQL driver-boundary error resolver. */
export interface PostgresBoundaryOptions {
  readonly target?: string;
  readonly space?: string;
  readonly entity?: string;
  readonly phase: DbErrorPhase;
  readonly commitPhase?: boolean;
  readonly rlsContext?: boolean;
  readonly forcedCode?: DbErrorCode;
  readonly mapError?: DbDriverErrorMapper;
  readonly skipErrorMapper?: boolean;
}

/** Result of resolving a PostgreSQL driver error at the boundary. */
export interface PostgresBoundaryOutcome {
  /** Bounded sanitized `DbError` suitable for telemetry, logs, and default callers. */
  readonly defaultError: DbError;
  /** Error thrown to the caller (`defaultError` or the opt-in hook's returned `Error`). */
  readonly thrown: unknown;
}

/**
 * Single PostgreSQL driver-boundary error resolver shared across the pool, guarded connection,
 * guarded session, space handle, and `BEGIN` / `COMMIT` paths.
 *
 * Runs the opt-in synchronous `mapError` hook at most once per driver failure. If `mapError`
 * throws, returns `undefined`, returns a non-`Error`, or returns a thenable/Promise, falls back
 * cleanly to the default sanitized `DbError`.
 */
export function resolvePostgresBoundary(
  error: unknown,
  options: PostgresBoundaryOptions,
): PostgresBoundaryOutcome {
  const { leaf } = unwrapDrizzleWrapper(error);

  // Already resolved by an inner driver boundary — never re-invoke `mapError` or clobber it.
  if (typeof leaf === 'object' && leaf !== null && translatedErrors.has(leaf)) {
    const recordedDefault = resolvedDefaultByThrown.get(leaf);
    return {
      defaultError: recordedDefault ??
        new DbError('db.query.failed', {
          ...(options.target ? { target: options.target } : {}),
          ...(options.space ? { space: options.space } : {}),
        }),
      thrown: leaf,
    };
  }
  if (leaf instanceof DbError) {
    return { defaultError: leaf, thrown: leaf };
  }

  const defaultError = options.forcedCode
    ? new DbError(options.forcedCode, {
      ...(options.target ? { target: options.target } : {}),
      ...(options.space ? { space: options.space } : {}),
      ...(options.entity ? { entity: options.entity } : {}),
    })
    : mapPostgresError(leaf, {
      target: options.target,
      space: options.space,
      entity: options.entity,
      commitPhase: options.commitPhase,
      rlsContext: options.rlsContext,
    });

  if (!options.skipErrorMapper && options.mapError) {
    const ctx: DbErrorBoundaryContext = Object.freeze({
      phase: options.phase,
      ...(options.target ? { target: options.target } : {}),
      ...(options.space ? { space: options.space } : {}),
      ...(defaultError.sqlState ? { sqlState: defaultError.sqlState } : {}),
      ...(defaultError.constraint ? { constraint: defaultError.constraint } : {}),
      defaultError,
    });
    try {
      const mapped: unknown = options.mapError(leaf, ctx);
      if (mapped !== undefined) {
        if (isThenable(mapped)) {
          void Promise.resolve(mapped).catch(() => {});
        } else if (mapped instanceof Error) {
          if (!(mapped instanceof DbError)) {
            translatedErrors.add(mapped);
            resolvedDefaultByThrown.set(mapped, defaultError);
          }
          return { defaultError, thrown: mapped };
        }
      }
    } catch {
      // If the opt-in hook throws, fall back to the default sanitized DbError.
    }
  }

  return { defaultError, thrown: defaultError };
}

/** Resolve a driver-boundary error into the error to throw to the caller. */
export function resolvePostgresError(
  error: unknown,
  options: PostgresBoundaryOptions,
): unknown {
  return resolvePostgresBoundary(error, options).thrown;
}

/**
 * Resolve an error thrown by an application callback (`transaction`, `space.execute`,
 * `space.pipeline`, `space.parallel`).
 *
 * Application errors pass through untouched (`===` and `instanceof`). Errors born at a
 * driver boundary (already mapped `DbError`, hook-translated errors, marked raw driver
 * errors, `DrizzleQueryError` wrappers, or Drizzle connection-lost errors) remain mapped.
 */
export function resolvePostgresCallbackError(
  error: unknown,
  options: Omit<PostgresBoundaryOptions, 'phase'> & { readonly phase?: DbErrorPhase },
): unknown {
  if (error instanceof DbError) return error;
  if (typeof error === 'object' && error !== null) {
    if (translatedErrors.has(error)) return error;
    if (driverErrors.has(error) || hasDrizzleConnectionLostMark(error)) {
      return resolvePostgresError(error, { ...options, phase: options.phase ?? 'query' });
    }
    const { wrapped, leaf } = unwrapDrizzleWrapper(error);
    if (wrapped) {
      return resolvePostgresError(leaf, { ...options, phase: options.phase ?? 'query' });
    }
  }
  return error;
}
