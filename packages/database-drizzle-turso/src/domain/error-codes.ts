export const UNIQUE_ERRCODES: ReadonlySet<number> = new Set([1555, 2067, 2579]);
export const CHECK_ERRCODES: ReadonlySet<number> = new Set([19, 275, 531, 1043, 1299, 2323, 2835]);
/** Explicit 400 allowlist: SQLITE_TOOBIG (18) and SQLITE_MISMATCH (20); SQLITE_RANGE (25) stays 500. */
export const INVALID_INPUT_PRIMARY_CODES: ReadonlySet<number> = new Set([18, 20]);
export const DENIED_PRIMARY_CODES: ReadonlySet<number> = new Set([3, 8, 23]);
export const TIMEOUT_PRIMARY_CODES: ReadonlySet<number> = new Set([5, 6, 9]);
export const UNAVAILABLE_PRIMARY_CODES: ReadonlySet<number> = new Set([7, 10, 13, 14, 15]);
export const CORRUPT_PRIMARY_CODES: ReadonlySet<number> = new Set([11, 26]);

export const TIMEOUT_CODES: ReadonlySet<string> = new Set([
  'ETIMEDOUT',
  'HRANA_TIMEOUT',
  'STREAM_EXPIRED',
  'SQLITE_BUSY',
  'SQLITE_LOCKED',
  'SQLITE_INTERRUPT',
]);

export const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  'SQLITE_CANTOPEN',
  'SQLITE_IOERR',
  'SQLITE_FULL',
  'SQLITE_NOMEM',
  'SQLITE_PROTOCOL',
  'HRANA_STREAM_CLOSED',
  'STREAM_CLOSED',
  'NETWORK_ERROR',
  'SERVER_ERROR',
  'SYNC_OFFLINE',
  'ENOENT',
  'EIO',
  'ENOSPC',
  'EMFILE',
  'ENFILE',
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

export const DENIED_CODES: ReadonlySet<string> = new Set([
  'SQLITE_READONLY',
  'SQLITE_AUTH',
  'SQLITE_PERM',
  'HRANA_UNAUTHORIZED',
  'AUTH_INVALID',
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
  'BadResource',
]);
