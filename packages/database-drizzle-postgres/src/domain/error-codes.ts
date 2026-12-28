import type { DbErrorCode } from '@netscript/database/contracts';

export const SQLSTATE_PATTERN: RegExp = /^[0-9A-Z]{5}$/;
export const CONSTRAINT_NAME_PATTERN: RegExp = /^[a-zA-Z_][a-zA-Z0-9_$.-]{0,127}$/;
export const DRIZZLE_CONNECTION_LOST: symbol = Symbol.for('@drizzle-team/postgres/connectionLost');

export const DIRECT_SQLSTATE_MAP: ReadonlyMap<string, DbErrorCode> = new Map([
  ['23505', 'db.constraint.unique'],
  ['23P01', 'db.constraint.unique'],
  ['23503', 'db.constraint.foreign_key'],
  ['23001', 'db.constraint.foreign_key'],
  ['23514', 'db.constraint.check'],
  ['23502', 'db.constraint.check'],
  ['23000', 'db.constraint.check'],
  ['40002', 'db.constraint.check'],
  ['40001', 'db.tx.serialization_failure'],
  ['40P01', 'db.tx.deadlock_detected'],
  ['57014', 'db.connection.timeout'],
  ['55P03', 'db.connection.timeout'],
  ['25P03', 'db.connection.timeout'],
]);

export const CONNECTION_UNAVAILABLE_SQLSTATES: ReadonlySet<string> = new Set([
  '57P01',
  '57P02',
  '57P03',
  '57P04',
  '57P05',
  '3D000',
  '40003',
]);

export const TIMEOUT_DRIVER_CODES: ReadonlySet<string> = new Set([
  'QUERY_TIMEOUT',
  'CONNECT_TIMEOUT',
  'ETIMEDOUT',
]);

export const CONNECTION_DRIVER_CODES: ReadonlySet<string> = new Set([
  'CONNECTION_ENDED',
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
  'ECONNCLOSED',
  'POOL_EXHAUSTED',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'EAI_AGAIN',
  'EAI_NONAME',
  'EADDRNOTAVAIL',
  'ESHUTDOWN',
  'EPROTO',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED',
  'CERT_REVOKED',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** Five-character POSIX errno names that match `[0-9A-Z]{5}` but are never SQLSTATE codes. */
export const POSIX_NON_SQLSTATE_CODES: ReadonlySet<string> = new Set([
  'EPERM',
  'EBADF',
  'ENXIO',
  'E2BIG',
  'EBUSY',
  'EXDEV',
  'EFBIG',
  'EROFS',
  'ELOOP',
  'EPIPE',
]);

export const DENO_CONNECTION_ERROR_NAMES: ReadonlySet<string> = new Set([
  'ConnectionRefused',
  'ConnectionReset',
  'ConnectionAborted',
  'BrokenPipe',
  'UnexpectedEof',
  'AddrNotAvailable',
  'NetworkUnreachable',
  'HostUnreachable',
]);
