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
  /** Five-character SQLSTATE reported by the database server, when available. */
  readonly sqlState?: string;
  /** Schema constraint identifier reported by the database server, when available. */
  readonly constraint?: string;
  /** Suggested next step without driver details. */
  readonly nextAction: string;
}

/** Execution phase at the driver boundary where a database failure occurred. */
export type DbErrorPhase =
  | 'acquire'
  | 'begin'
  | 'query'
  | 'transaction'
  | 'commit'
  | 'rollback';

/** Bounded metadata passed alongside a raw driver error to an opt-in boundary mapper. */
export interface DbErrorBoundaryContext {
  /** Driver-boundary phase where the failure occurred. */
  readonly phase: DbErrorPhase;
  /** Logical target identifier, when configured. */
  readonly target?: string;
  /** Registered space identifier, when applicable. */
  readonly space?: string;
  /** Validated five-character SQLSTATE extracted from the driver error, when present. */
  readonly sqlState?: string;
  /** Validated schema constraint identifier extracted from the driver error, when present. */
  readonly constraint?: string;
  /** Default sanitized `DbError` NetScript will throw if the mapper returns `undefined`. */
  readonly defaultError: DbError;
}

/**
 * Synchronous opt-in hook invoked at the driver boundary before raw driver details are discarded.
 * Return an application `Error` to replace the default `DbError`, or `undefined` to keep it.
 */
export type DbDriverErrorMapper = (
  raw: unknown,
  context: DbErrorBoundaryContext,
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
  /** Five-character SQLSTATE reported by the database server, when available. */
  readonly sqlState?: string;
  /** Schema constraint identifier reported by the database server, when available. */
  readonly constraint?: string;

  /** Pass logical names and bounded server identifiers only. Driver messages and queries are never accepted. */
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
    if (typeof names.sqlState === 'string' && /^[0-9A-Z]{5}$/.test(names.sqlState)) {
      this.sqlState = names.sqlState;
    }
    if (
      typeof names.constraint === 'string' &&
      /^[a-zA-Z_][a-zA-Z0-9_$.-]{0,127}$/.test(names.constraint)
    ) {
      this.constraint = names.constraint;
    }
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
