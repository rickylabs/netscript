/**
 * Closed structural mapping from NetScript `DbError` codes to sanitized oRPC
 * failure metadata, without importing `@netscript/database` (avoiding a cycle
 * with `@netscript/database-drizzle -> @netscript/telemetry`).
 *
 * Exact codes and HTTP/RPC mappings mirror `packages/database/src/contracts/error.ts`.
 *
 * @module
 */

import { ORPCError } from '@orpc/client';

/** Resolved sanitized `DbError` transport metadata. */
export interface SanitizedDbFailure {
  readonly code: string;
  readonly status: number;
  readonly message: string;
  readonly dbCode: string;
  readonly retryable: boolean;
}

const DB_ERROR_MAP: Readonly<Record<string, readonly [string, number, boolean, string]>> = Object
  .freeze({
    'db.query.not_found': ['NOT_FOUND', 404, false, 'Record not found'],
    'db.query.invalid_input': ['BAD_REQUEST', 400, false, 'Invalid database input value'],
    'db.query.failed': ['INTERNAL_SERVER_ERROR', 500, false, 'Database query failed'],
    'db.constraint.unique': ['CONFLICT', 409, false, 'Unique constraint violated'],
    'db.constraint.foreign_key': ['BAD_REQUEST', 400, false, 'Referenced record not found'],
    'db.constraint.check': ['BAD_REQUEST', 400, false, 'Value failed validation constraint'],
    'db.tx.serialization_failure': [
      'SERVICE_UNAVAILABLE',
      503,
      true,
      'Transient transaction conflict',
    ],
    'db.tx.deadlock_detected': ['SERVICE_UNAVAILABLE', 503, true, 'Transient database deadlock'],
    'db.tx.context_mismatch': [
      'INTERNAL_SERVER_ERROR',
      500,
      false,
      'Database transaction context error',
    ],
    'db.tx.unknown_commit_outcome': [
      'INTERNAL_SERVER_ERROR',
      500,
      false,
      'Database transaction outcome unknown',
    ],
    'db.connection.unavailable': ['SERVICE_UNAVAILABLE', 503, true, 'Database service unavailable'],
    'db.connection.timeout': ['GATEWAY_TIMEOUT', 504, true, 'Database operation timed out'],
    'db.rls.denied': ['FORBIDDEN', 403, false, 'Access denied by row-level security policy'],
    'db.rls.snapshot_filtered': [
      'FORBIDDEN',
      403,
      false,
      'CDC snapshot blocked by row-level security',
    ],
    'db.capability.unsupported': [
      'INTERNAL_SERVER_ERROR',
      500,
      false,
      'Database capability unsupported',
    ],
    'db.policy.denied': ['FORBIDDEN', 403, false, 'Database operation denied by policy'],
    'db.migration.stale_plan': [
      'INTERNAL_SERVER_ERROR',
      500,
      false,
      'Database migration plan is stale',
    ],
    'db.migration.digest_mismatch': [
      'INTERNAL_SERVER_ERROR',
      500,
      false,
      'Database migration digest mismatch',
    ],
  });

/**
 * Structurally match a NetScript `DbError` and return its exact sanitized HTTP/oRPC
 * failure metadata, or `undefined` when the error is not a known `DbError`.
 */
export function dbFailure(error: Error & { code?: unknown }): SanitizedDbFailure | undefined {
  if (error.name !== 'DbError' || error instanceof ORPCError) return undefined;
  const dbCode = typeof error.code === 'string' ? error.code : undefined;
  if (!dbCode || !Object.hasOwn(DB_ERROR_MAP, dbCode)) return undefined;
  const [code, status, retryable, message] = DB_ERROR_MAP[dbCode]!;
  return { code, status, message, dbCode, retryable };
}

/** Construct a strictly sanitized `ORPCError` from a resolved `DbError` (zero `cause` / SQL leak). */
export function toSanitizedDbOrpcError(
  resolved: { code: string; status: number; message?: string; dbCode: string; retryable?: boolean },
  exposeInternal: boolean,
): ORPCError<string, unknown> {
  return new ORPCError(resolved.code, {
    message: !exposeInternal && resolved.status >= 500 ? 'Internal server error' : resolved.message,
    data: { code: resolved.dbCode, retryable: resolved.retryable === true },
  });
}
