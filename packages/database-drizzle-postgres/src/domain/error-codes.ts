export const CONSTRAINT_NAME_PATTERN: RegExp = /^[a-zA-Z_][a-zA-Z0-9_$.-]{0,127}$/;
export const DRIZZLE_CONNECTION_LOST: symbol = Symbol.for('@drizzle-team/postgres/connectionLost');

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
