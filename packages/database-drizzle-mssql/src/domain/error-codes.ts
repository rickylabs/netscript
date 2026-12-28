/**
 * Explicit 400 allowlist: supplied value does not fit type, range, length, conversion,
 * or JSON text syntax. SQL expression faults (`8116`, `8117`, `8134`, `517`, `529`, `535`)
 * remain `db.query.failed` (500).
 */
export const INVALID_INPUT_NUMBERS: ReadonlySet<number> = new Set([
  220,
  232,
  241,
  242,
  245,
  248,
  295,
  2628,
  8114,
  8115,
  8152,
  8169,
  13609,
]);

/** SQL Server In-Memory OLTP and snapshot serialization conflict numbers. */
export const SERIALIZATION_NUMBERS: ReadonlySet<number> = new Set([
  3960,
  3961,
  41302,
  41305,
  41325,
]);

export const DENIED_NUMBERS: ReadonlySet<number> = new Set([
  229,
  230,
  262,
  297,
  300,
  18452,
  18456,
  18470,
  18486,
  18487,
  18488,
]);

/** Transient SQL Server, Availability Group (983), and Azure SQL (10936, etc.) numbers. */
export const TRANSIENT_SERVER_NUMBERS: ReadonlySet<number> = new Set([
  20,
  64,
  233,
  701,
  802,
  983,
  4060,
  8645,
  10053,
  10054,
  10060,
  10928,
  10929,
  10936,
  17142,
  18401,
  40197,
  40501,
  40540,
  40613,
  49918,
  49919,
  49920,
]);

/** The server sends one of these when it ends the session, whatever it was doing for it. */
export const SESSION_END_NUMBERS: ReadonlySet<number> = new Set([
  20,
  64,
  233,
  596,
  983,
  6005,
  10053,
  10054,
  10060,
  17142,
  40197,
  40540,
  40613,
]);

export const TIMEOUT_CODES: ReadonlySet<string> = new Set([
  'ETIMEOUT',
  'ETIMEDOUT',
  'ECANCEL',
  'ABORT_ERR',
]);

export const CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ESOCKET',
  'ECONNCLOSED',
  'ENOTOPEN',
  'ENOCONN',
  'EINSTLOOKUP',
  'E_POOL_ACQUIRE',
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
