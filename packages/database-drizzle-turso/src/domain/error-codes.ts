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

export const UNIQUE_MESSAGE_RE: RegExp =
  /UNIQUE constraint failed|PRIMARY KEY constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i;
export const FOREIGN_KEY_MESSAGE_RE: RegExp =
  /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i;
export const INVALID_INPUT_MESSAGE_RE: RegExp =
  /SQLITE_MISMATCH|SQLITE_TOOBIG|SQLITE_CONSTRAINT_DATATYPE|datatype mismatch|cannot store .* value in .* column|string or blob too big|integer overflow|only finite numbers.*can be passed|outside SQLite's signed 64-bit integer range/i;
export const CHECK_MESSAGE_RE: RegExp =
  /CHECK constraint failed|NOT NULL constraint failed|SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT_NOTNULL/i;
export const DENIED_SQLITE_MESSAGE_RE: RegExp =
  /SQLITE_READONLY|SQLITE_AUTH|SQLITE_PERM|attempt to write a readonly database/i;
export const DENIED_HTTP_MESSAGE_RE: RegExp =
  /HTTP error!\s*status:\s*(?:401|403)\b|unauthorized|forbidden|invalid.*token|HRANA_UNAUTHORIZED|AUTH_INVALID/i;
export const CORRUPT_MESSAGE_RE: RegExp =
  /SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database/i;
export const TIMEOUT_SQLITE_MESSAGE_RE: RegExp =
  /SQLITE_BUSY|SQLITE_LOCKED|SQLITE_INTERRUPT|database is locked|database table is locked|database schema is locked/i;
export const TIMEOUT_HTTP_MESSAGE_RE: RegExp =
  /HTTP error!\s*status:\s*(?:408|504)\b|HRANA_TIMEOUT|STREAM_EXPIRED|timed?\s*out|abort(?:ed)?/i;
export const UNAVAILABLE_SQLITE_MESSAGE_RE: RegExp =
  /SQLITE_CANTOPEN|SQLITE_IOERR|SQLITE_FULL|SQLITE_NOMEM|SQLITE_PROTOCOL|unable to open database|disk I\/O error|I\/O failure|database or disk is full|database(?: connection)? is not open|database is closed/i;
export const UNAVAILABLE_HTTP_MESSAGE_RE: RegExp =
  /HTTP error!\s*status:\s*(?:429|502|503)\b|no response body|no cursor response received|error sending request|fetch failed|failed to fetch|network\s+(?:error|reset|unreachable|failure)|connection\s+(?:is\s+)?(?:lost|closed|terminated|ended|refused|reset)|remote primary.*unreachable|tls\s+handshake|ssl\s+handshake/i;

export function matchesSqliteFamily(code: string, family: string): boolean {
  return code === family || code.startsWith(family + '_');
}
