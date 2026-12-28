/** Closed database failure codes shared by adapters and transports. */
export type DbErrorCode =
  | 'db.query.not_found'
  | 'db.query.invalid_input'
  | 'db.query.failed'
  | 'db.constraint.unique'
  | 'db.constraint.foreign_key'
  | 'db.constraint.check'
  | 'db.tx.serialization_failure'
  | 'db.tx.deadlock_detected'
  | 'db.tx.context_mismatch'
  | 'db.tx.unknown_commit_outcome'
  | 'db.connection.unavailable'
  | 'db.connection.timeout'
  | 'db.rls.denied'
  | 'db.rls.snapshot_filtered'
  | 'db.capability.unsupported'
  | 'db.policy.denied'
  | 'db.migration.stale_plan'
  | 'db.migration.digest_mismatch';

/** Safe diagnostic fields for a database operation. */
export interface DbErrorDetails {
  /** Stable database failure code. */
  readonly code: DbErrorCode;
  /**
   * Whether the failure is a recognized transient condition that may succeed on retry.
   * On `db.query.failed`, `false` means there is no known reason why repeating the same call would succeed later.
   */
  readonly retryable: boolean;
  /** Logical target identifier, when available. */
  readonly target?: string;
  /** Registered space identifier, when available. */
  readonly space?: string;
  /** Suggested next step without driver details. */
  readonly nextAction: string;
}

/**
 * Replace the error of a failed driver call with an error of the application.
 *
 * NetScript calls the function once for each failure, before it discards the raw driver error.
 * The return value counts only when it is an `Error` that is not the raw error and does not carry
 * it, as a `cause` or in the `errors` of an `AggregateError`. In every other case the caller gets
 * `defaultError`: when the function returns nothing, a promise or the raw error, and when it
 * throws. After an unknown `COMMIT` a retryable `DbError` does not count either.
 */
export type DbDriverErrorMapper = (
  raw: unknown,
  context: {
    /**
     * What failed. `acquire` is the wait for a connection, `transaction` the deadline of the
     * whole transaction.
     */
    readonly phase: 'acquire' | 'begin' | 'query' | 'transaction' | 'commit';
    /** The error that the caller gets without a replacement. It is frozen. */
    readonly defaultError: DbError;
  },
) => Error | undefined;

/** RPC status names for the public database error mapping. */
export type DbRpcCode =
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BAD_REQUEST'
  | 'FORBIDDEN'
  | 'SERVICE_UNAVAILABLE'
  | 'GATEWAY_TIMEOUT'
  | 'INTERNAL_SERVER_ERROR';

const statuses: Record<DbRpcCode, number> = {
  NOT_FOUND: 404,
  CONFLICT: 409,
  BAD_REQUEST: 400,
  FORBIDDEN: 403,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
  INTERNAL_SERVER_ERROR: 500,
};
const failures: Record<DbErrorCode, readonly [DbRpcCode, string]> = {
  'db.query.not_found': ['NOT_FOUND', 'Check the record identifier and try again.'],
  'db.query.invalid_input': ['BAD_REQUEST', 'Check the supplied values and types.'],
  'db.query.failed': ['INTERNAL_SERVER_ERROR', 'Check the query and server logs.'],
  'db.constraint.unique': ['CONFLICT', 'Choose a different unique value.'],
  'db.constraint.foreign_key': ['BAD_REQUEST', 'Check the referenced record.'],
  'db.constraint.check': ['BAD_REQUEST', 'Check the supplied values.'],
  'db.tx.serialization_failure': ['SERVICE_UNAVAILABLE', 'Retry the complete transaction.'],
  'db.tx.deadlock_detected': ['SERVICE_UNAVAILABLE', 'Retry the complete transaction.'],
  'db.tx.context_mismatch': [
    'INTERNAL_SERVER_ERROR',
    'Use the current transaction in its original scope.',
  ],
  'db.tx.unknown_commit_outcome': [
    'INTERNAL_SERVER_ERROR',
    'Verify whether the change committed before retrying.',
  ],
  'db.connection.unavailable': ['SERVICE_UNAVAILABLE', 'Check database availability and retry.'],
  'db.connection.timeout': ['GATEWAY_TIMEOUT', 'Check connection capacity and retry.'],
  'db.rls.denied': ['FORBIDDEN', 'Check tenant access.'],
  'db.rls.snapshot_filtered': [
    'FORBIDDEN',
    'Grant BYPASSRLS to the replication role for initial CDC snapshots.',
  ],
  'db.capability.unsupported': [
    'INTERNAL_SERVER_ERROR',
    'Choose a supported operation for this target.',
  ],
  'db.policy.denied': ['FORBIDDEN', 'Request permission for this operation.'],
  'db.migration.stale_plan': ['INTERNAL_SERVER_ERROR', 'Plan against the current schema.'],
  'db.migration.digest_mismatch': [
    'INTERNAL_SERVER_ERROR',
    'Verify the approved migration and plan again.',
  ],
};

// Kept outside the error, where no serializer finds it.
const serverReports = new WeakMap<
  object,
  { readonly sqlState?: string; readonly constraint?: string }
>();

function accepted(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === 'string' && pattern.test(value) ? value : undefined;
}

/** A database failure with a fixed message, HTTP status and RPC code. */
export class DbError extends Error implements DbErrorDetails {
  /** Stable failure code. */
  readonly code: DbErrorCode;
  /**
   * `true` for recognized transient failures (`503` and `504`) that may succeed on retry.
   * On `db.query.failed`, `false` means there is no known reason why repeating the same call would succeed later.
   */
  readonly retryable: boolean;
  /** HTTP response status. */
  readonly status: number;
  /** RPC error code, independent of the transport library. */
  readonly rpcCode: DbRpcCode;
  /** Action the caller can take. */
  readonly nextAction: string;
  /** Registered target name. */
  readonly target?: string;
  /** Registered space name. */
  readonly space?: string;
  /** Registered entity name. */
  readonly entity?: string;

  /** Pass logical names and identifiers of the server only. Driver messages and queries are never accepted. */
  constructor(
    code: DbErrorCode,
    names: {
      target?: string;
      space?: string;
      entity?: string;
      sqlState?: string;
      constraint?: string;
    } = {},
  ) {
    if (typeof code !== 'string' || !Object.hasOwn(failures, code)) {
      throw new TypeError('Unknown database error code.');
    }
    const [rpcCode, action] = failures[code];
    super(code);
    this.name = 'DbError';
    this.code = code;
    this.rpcCode = rpcCode;
    this.status = statuses[rpcCode];
    this.retryable = this.status === 503 || this.status === 504;
    this.nextAction = action;
    for (const key of ['target', 'space', 'entity'] as const) {
      const value = names[key];
      if (typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(value)) {
        this[key] = value;
      }
    }
    const sqlState = accepted(names.sqlState, /^[0-9A-Z]{5}$/);
    const constraint = accepted(names.constraint, /^[a-zA-Z_][a-zA-Z0-9_$.-]{0,127}$/);
    if (sqlState || constraint) serverReports.set(this, { sqlState, constraint });
  }

  /**
   * SQLSTATE that the database server reported, for decisions on the server. It is no property of
   * the object itself, so a copy, a log or a response does not contain it.
   */
  get sqlState(): string | undefined {
    return serverReports.get(this)?.sqlState;
  }

  /** Name of the violated constraint, for decisions on the server. It is hidden like `sqlState`. */
  get constraint(): string | undefined {
    return serverReports.get(this)?.constraint;
  }
}

/**
 * Return the first row or throw a non-retryable db.query.not_found error.
 *
 * @param rows Query results in order.
 * @param names Optional registered space and entity names for diagnostics.
 * @returns The original first row.
 * @example
 * ```ts
 * import { requireRow } from '@netscript/database/contracts';
 * const order = requireRow([{ id: 1 }], { space: 'orders' });
 * ```
 */
export function requireRow<T>(rows: readonly T[], names?: { space?: string; entity?: string }): T {
  if (!rows.length) throw new DbError('db.query.not_found', names);
  return rows[0]!;
}
