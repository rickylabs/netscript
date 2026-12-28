import { type DbDriverErrorMapper, DbError } from '../contracts/error.ts';

/** Where a driver call failed. */
export interface DriverErrorSite {
  /** What the driver was doing. */
  readonly phase: 'acquire' | 'begin' | 'query' | 'transaction' | 'commit';
  /** Registered space of the call. */
  readonly space?: string;
  /** Signal of the call. Its reason belongs to the application and describes no driver failure. */
  readonly signal?: AbortSignal;
}

/**
 * What became of a `COMMIT`. The database server decides about `committed` and `refused`. After
 * `unknown` it was sent, but the answer is missing. `not_sent` leaves nothing in the database.
 */
export type CommitResult =
  | { readonly outcome: 'committed' }
  | { readonly outcome: 'refused' | 'unknown' | 'not_sent'; readonly error: Error };

/** The place where the raw errors of one database target become errors of NetScript. */
export interface DriverErrors<Site extends DriverErrorSite> {
  /**
   * Classify a raw error without calling the hook of the application, for a measurement. The same
   * raw error gives the same object. `translate()` accepts that object as well.
   */
  record(raw: unknown, site: Site): DbError;
  /** The error for the caller. The hook of the application runs once for each failure. */
  translate(raw: unknown, site: Site): Error;
  /** Describe a `COMMIT` that gave no confirmation. The class of the raw error decides nothing. */
  commitFailed(
    outcome: 'refused' | 'unknown' | 'not_sent',
    raw: unknown,
    site: Omit<Site, 'phase'>,
  ): CommitResult;
}

interface Failure {
  readonly phase: DriverErrorSite['phase'];
  readonly defaultError: DbError;
  readonly unknownCommit: boolean;
  /** Dropped as soon as the hook has seen it. */
  pending?: { readonly raw: unknown; readonly mapError: DbDriverErrorMapper };
  outcome?: Error;
}

/** Finds a failure by its raw error, its default error and the error of the application. */
const failures = new WeakMap<object, Failure>();

function isObject(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

/** An error with everything that it carries as `cause` or in the `errors` of an `AggregateError`. */
function carried(error: unknown): ReadonlySet<unknown> {
  const found = new Set<unknown>([error]);
  // The loop also visits what it adds, and a set takes each error of a cycle once.
  for (const entry of found) {
    if (!isObject(entry)) continue;
    const errors: unknown = Reflect.get(entry, 'errors');
    const inner = Array.isArray(errors) ? errors : [];
    for (const next of [Reflect.get(entry, 'cause'), ...inner]) {
      if (isObject(next)) found.add(next);
    }
  }
  return found;
}

function isRetryableDbError(error: Error): boolean {
  return (error instanceof DbError || error.name === 'DbError') &&
    Reflect.get(error, 'retryable') === true;
}

function replacement(failure: Failure): Error | undefined {
  const { raw, mapError } = failure.pending!;
  const { phase, defaultError } = failure;
  try {
    // The caller can get the default error, so the hook may read it and not change it.
    const answer: unknown = mapError(
      raw,
      Object.freeze({ phase, defaultError: Object.freeze(defaultError) }),
    );
    if (!(answer instanceof Error)) {
      // The answer of an asynchronous function comes too late, and so does its rejection.
      if (isObject(answer)) void Promise.resolve(answer).catch(() => {});
      return undefined;
    }
    if (!carried(answer).isDisjointFrom(carried(raw))) return undefined;
    // The write may be in the database. A retry could repeat it.
    if (failure.unknownCommit && isRetryableDbError(answer)) return undefined;
    return answer;
  } catch {
    return undefined;
  }
}

function outcomeOf(failure: Failure): Error {
  if (!failure.outcome) {
    failure.outcome = (failure.pending && replacement(failure)) ?? failure.defaultError;
    failure.pending = undefined;
    failures.set(failure.outcome, failure);
  }
  return failure.outcome;
}

/**
 * Find what NetScript knows about an error that it gave to the application.
 *
 * @param error An error that the application may have replaced.
 * @returns The phase and the default error, or nothing for an error of the application.
 * @example
 * ```ts
 * import { driverFailure } from '@netscript/database/driver';
 * const sqlState = (error: unknown) => driverFailure(error)?.defaultError.sqlState;
 * ```
 */
export function driverFailure(
  error: unknown,
): { readonly phase: DriverErrorSite['phase']; readonly defaultError: DbError } | undefined {
  return isObject(error) ? failures.get(error) : undefined;
}

/**
 * The error to throw for one that a callback of the application threw. It is the same object,
 * except for a raw driver error that the hook kept: this one gives the error of its failure.
 *
 * @param error What the callback threw.
 * @returns The same object, or the translation of a raw driver error.
 * @example
 * ```ts
 * import { callbackError } from '@netscript/database/driver';
 * const reason = new Error('Out of stock');
 * callbackError(reason) === reason;
 * ```
 */
export function callbackError(error: unknown): unknown {
  const failure = isObject(error) ? failures.get(error) : undefined;
  return !failure || error === failure.defaultError ? error : outcomeOf(failure);
}

/**
 * Create the place where the raw errors of one database target become errors of NetScript.
 *
 * An adapter catches each driver call there. A raw error keeps its first translation, so a failure
 * that passes several layers stays one object with one phase and one call of the hook.
 *
 * @param options Classification of a raw error, name of the target, and the optional hook.
 * @returns The translations for this target.
 * @example
 * ```ts
 * import { DbError } from '@netscript/database/contracts';
 * import { createDriverErrors } from '@netscript/database/driver';
 * const errors = createDriverErrors({
 *   target: 'main',
 *   classify: (_raw, { space }) => new DbError('db.query.failed', { target: 'main', space }),
 * });
 * async function query<T>(send: () => Promise<T>): Promise<T> {
 *   try {
 *     return await send();
 *   } catch (error) {
 *     throw errors.translate(error, { phase: 'query' });
 *   }
 * }
 * ```
 */
export function createDriverErrors<Site extends DriverErrorSite>(options: {
  readonly target?: string;
  readonly classify: (raw: unknown, site: Site) => DbError;
  readonly mapError?: DbDriverErrorMapper;
}): DriverErrors<Site> {
  const { target, classify, mapError } = options;

  function isAbort(raw: unknown, { signal }: Pick<DriverErrorSite, 'signal'>): boolean {
    return signal !== undefined && signal.aborted && raw === signal.reason;
  }

  function enter(
    raw: unknown,
    site: DriverErrorSite,
    defaultError: DbError,
    unknownCommit = false,
  ): Failure {
    const { phase } = site;
    const pending = mapError && { raw, mapError };
    const failure: Failure = { phase, defaultError, unknownCommit, pending };
    failures.set(defaultError, failure);
    // The application may throw the reason of its own abort, and gets it back unchanged.
    if (isObject(raw) && !isAbort(raw, site) && !failures.has(raw)) failures.set(raw, failure);
    return failure;
  }

  /** Nothing for an error that NetScript itself threw below the driver call. */
  function find(raw: unknown, site: Site): Failure | undefined {
    if (isAbort(raw, site)) {
      return enter(raw, site, new DbError('db.connection.timeout', { target, space: site.space }));
    }
    const known = isObject(raw) ? failures.get(raw) : undefined;
    if (known || raw instanceof DbError) return known;
    return enter(raw, site, classify(raw, site));
  }

  return Object.freeze<DriverErrors<Site>>({
    record: (raw, site) => find(raw, site)?.defaultError ?? raw as DbError,
    translate(raw, site) {
      const failure = find(raw, site);
      return failure ? outcomeOf(failure) : raw as DbError;
    },
    commitFailed(outcome, raw, names) {
      const site = { ...names, phase: 'commit' } as Site;
      const { space, signal } = site;
      const aborted = isAbort(raw, site);
      const defaultError = outcome === 'not_sent'
        ? new DbError(signal?.aborted ? 'db.connection.timeout' : 'db.connection.unavailable', {
          target,
          space,
        })
        : outcome === 'unknown'
        ? new DbError('db.tx.unknown_commit_outcome', {
          target,
          space,
          sqlState: aborted ? undefined : classify(raw, site).sqlState,
        })
        : classify(raw, site);
      return {
        outcome,
        error: outcomeOf(enter(raw, site, defaultError, outcome === 'unknown')),
      };
    },
  });
}
