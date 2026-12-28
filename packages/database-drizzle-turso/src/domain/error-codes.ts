export const UNIQUE_ERRCODES: ReadonlySet<number> = new Set([1555, 2067, 2579]);
export const CHECK_ERRCODES: ReadonlySet<number> = new Set([19, 275, 531, 1043, 1299, 2323, 2835]);
/** Explicit 400 allowlist: SQLITE_TOOBIG (18) and SQLITE_MISMATCH (20); SQLITE_RANGE (25) stays 500. */
export const INVALID_INPUT_PRIMARY_CODES: ReadonlySet<number> = new Set([18, 20]);
export const DENIED_PRIMARY_CODES: ReadonlySet<number> = new Set([3, 8, 23]);
export const TIMEOUT_PRIMARY_CODES: ReadonlySet<number> = new Set([5, 6, 9]);
export const UNAVAILABLE_PRIMARY_CODES: ReadonlySet<number> = new Set([7, 10, 13, 14, 15]);
export const CORRUPT_PRIMARY_CODES: ReadonlySet<number> = new Set([11, 26]);

/** After these errors a write can be in the file, in the journal, or nowhere. */
export const UNCERTAIN_PRIMARY_CODES: ReadonlySet<number> = new Set([
  ...UNAVAILABLE_PRIMARY_CODES,
  ...CORRUPT_PRIMARY_CODES,
  9,
]);
export const UNCERTAIN_CODE: RegExp =
  /^SQLITE_(?:INTERRUPT|NOMEM|IOERR|CORRUPT|FULL|CANTOPEN|PROTOCOL|NOTADB)/;
export const UNCERTAIN_TEXT: RegExp =
  /\bI\/O (?:error|failure)|\bcorrupt|\bmalformed\b|\bnot a database\b|\b(?:disk|database) is full\b|\bout of memory\b|\binterrupt/i;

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

export function matchesSqliteFamily(code: string, family: string): boolean {
  return code === family || code.startsWith(family + '_');
}

export const LOCAL_ENGINE_PREFIX: RegExp =
  /^(?:step failed|prepare failed|failed to consume stmt):\s*/;
/** Written by the drivers themselves when a handle is used after it was closed. */
export const CLOSED_HANDLE_TEXT: RegExp = /^The database connection is not open$/;
export const ANCHORED_UNIQUE_TEXT: RegExp = /^(?:UNIQUE|PRIMARY KEY) constraint failed(?::|$)/i;
export const ANCHORED_FK_TEXT: RegExp = /^FOREIGN KEY constraint failed(?::|$)/i;
export const ANCHORED_CHECK_TEXT: RegExp = /^(?:CHECK|NOT NULL) constraint failed(?::|$)/i;
export const ANCHORED_INPUT_TEXT: RegExp =
  /^(?:datatype mismatch|cannot store \S+ value in \S+ column\b|string or blob too big\b)/i;
export const ANCHORED_LOCKED_TEXT: RegExp =
  /^(?:database is locked|database table is locked|database schema is locked)(?:$|[.:;\s])/i;

export const REMOTE_UNIQUE_TEXT: RegExp =
  /\b(?:SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY)\b/;
export const REMOTE_FK_TEXT: RegExp = /\bSQLITE_CONSTRAINT_FOREIGNKEY\b/;
export const REMOTE_INPUT_TEXT: RegExp =
  /\b(?:SQLITE_MISMATCH|SQLITE_TOOBIG|SQLITE_CONSTRAINT_DATATYPE)\b|^Only finite numbers \(not Infinity or NaN\) can be passed as arguments|^BigInt value is outside SQLite's signed 64-bit integer range/;
export const REMOTE_CHECK_TEXT: RegExp =
  /\b(?:SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT_NOTNULL)\b/;
export const REMOTE_DENIED_TEXT: RegExp =
  /^HTTP error!\s*status:\s*(?:401|403)\b|\b(?:SQLITE_READONLY|SQLITE_AUTH|SQLITE_PERM|HRANA_UNAUTHORIZED|AUTH_INVALID)\b|^attempt to write a readonly database\b|\b(?:unauthorized|forbidden)\b|invalid.*token/i;
export const REMOTE_CORRUPT_TEXT: RegExp =
  /\b(?:SQLITE_CORRUPT|SQLITE_NOTADB)\b|^database disk image is malformed\b|^file is not a database\b/i;
export const REMOTE_TIMEOUT_TEXT: RegExp =
  /^HTTP error!\s*status:\s*(?:408|504)\b|\b(?:SQLITE_BUSY|SQLITE_LOCKED|SQLITE_INTERRUPT|HRANA_TIMEOUT|STREAM_EXPIRED)\b|timed?\s*out|abort(?:ed)?/i;
export const REMOTE_UNAVAILABLE_TEXT: RegExp =
  /^HTTP error!\s*status:\s*(?:429|502|503)\b|\b(?:SQLITE_CANTOPEN|SQLITE_IOERR|SQLITE_FULL|SQLITE_NOMEM|SQLITE_PROTOCOL)\b|^(?:No response body|No cursor response received)$|unable to open database|disk I\/O error|I\/O failure|database or disk is full|error sending request|fetch failed|failed to fetch|network\s+(?:error|reset|unreachable|failure)|connection\s+(?:is\s+)?(?:lost|closed|terminated|ended|refused|reset)|remote primary.*unreachable|tls\s+handshake|ssl\s+handshake/i;
