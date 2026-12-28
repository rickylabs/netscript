export const SQLSTATE_PATTERN: RegExp = /^[0-9A-Z]{5}$/;

/** Known SQL/expression faults that must stay 500 even when MySQL reports SQLSTATE 23000 or 22012. */
export const QUERY_FAILED_CODES: ReadonlySet<string> = new Set([
  'ER_NON_UNIQ_ERROR',
  'ER_DIVISION_BY_ZERO',
  'ER_INVALID_JSON_PATH',
]);
export const QUERY_FAILED_ERRNOS: ReadonlySet<number> = new Set([1052, 1365, 3143]);

export const UNIQUE_CODES: ReadonlySet<string> = new Set([
  'ER_DUP_ENTRY',
  'ER_DUP_KEY',
  'ER_DUP_UNIQUE',
  'ER_DUP_ENTRY_WITH_KEY_NAME',
]);
export const UNIQUE_ERRNOS: ReadonlySet<number> = new Set([1022, 1062, 1169, 1586]);

export const FOREIGN_KEY_CODES: ReadonlySet<string> = new Set([
  'ER_NO_REFERENCED_ROW',
  'ER_ROW_IS_REFERENCED',
  'ER_ROW_IS_REFERENCED_2',
  'ER_NO_REFERENCED_ROW_2',
]);
export const FOREIGN_KEY_ERRNOS: ReadonlySet<number> = new Set([1216, 1217, 1451, 1452]);

export const CHECK_CODES: ReadonlySet<string> = new Set([
  'ER_CHECK_CONSTRAINT_VIOLATED',
  'ER_BAD_NULL_ERROR',
  'ER_NO_DEFAULT_FOR_FIELD',
  'ER_PRIMARY_CANT_HAVE_NULL',
]);
export const CHECK_ERRNOS: ReadonlySet<number> = new Set([1048, 1171, 1364, 3819]);

/** Explicit 400 allowlist: supplied value does not fit type, range, length, encoding, or JSON text. */
export const INVALID_INPUT_CODES: ReadonlySet<string> = new Set([
  'ER_WARN_DATA_OUT_OF_RANGE',
  'WARN_DATA_TRUNCATED',
  'ER_TRUNCATED_WRONG_VALUE',
  'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD',
  'ER_DATA_TOO_LONG',
  'ER_WRONG_VALUE_FOR_TYPE',
  'ER_WRONG_VALUE',
  'ER_DATA_OUT_OF_RANGE',
  'ER_INVALID_JSON_TEXT',
  'ER_INVALID_JSON_TEXT_IN_PARAM',
  'ER_INVALID_JSON_CHARSET',
  'ER_INVALID_JSON_VALUE_FOR_CAST',
]);
export const INVALID_INPUT_ERRNOS: ReadonlySet<number> = new Set([
  1264,
  1265,
  1292,
  1366,
  1406,
  1411,
  1525,
  1690,
  3140,
  3141,
  3144,
  3156,
]);
export const INVALID_INPUT_SQLSTATES: ReadonlySet<string> = new Set([
  '22001',
  '22003',
  '22007',
  '22008',
  '22009',
  '22021',
  '22026',
  '22030',
  '22032',
  '22P02',
  '22P03',
  '22P05',
]);

export const DENIED_CODES: ReadonlySet<string> = new Set([
  'ER_DBACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_ERROR',
  'ER_TABLEACCESS_DENIED_ERROR',
  'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_SPECIFIC_ACCESS_DENIED_ERROR',
  'ER_PROCACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_NO_PASSWORD_ERROR',
]);
export const DENIED_ERRNOS: ReadonlySet<number> = new Set([
  1044,
  1045,
  1142,
  1143,
  1227,
  1370,
  1698,
]);

export const TIMEOUT_CODES: ReadonlySet<string> = new Set([
  'ER_LOCK_WAIT_TIMEOUT',
  'ER_QUERY_INTERRUPTED',
  'ER_QUERY_TIMEOUT',
  'ER_LOCK_NOWAIT',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'POOL_ACQUIRE_TIMEOUT',
  'ETIMEDOUT',
]);
export const TIMEOUT_ERRNOS: ReadonlySet<number> = new Set([1205, 1317, 3024, 3572]);

export const CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ER_DISK_FULL',
  'ER_OUTOFMEMORY',
  'ER_OUT_OF_SORTMEMORY',
  'ER_CON_COUNT_ERROR',
  'ER_BAD_DB_ERROR',
  'ER_SERVER_SHUTDOWN',
  'ER_FORCING_CLOSE',
  'ER_IPSOCK_ERROR',
  'ER_RECORD_FILE_FULL',
  'ER_ABORTING_CONNECTION',
  'ER_NET_READ_ERROR',
  'ER_NET_READ_INTERRUPTED',
  'ER_NET_ERROR_ON_WRITE',
  'ER_NET_WRITE_INTERRUPTED',
  'ER_TOO_MANY_USER_CONNECTIONS',
  'ER_USER_LIMIT_REACHED',
  'ER_OPTION_PREVENTS_STATEMENT',
  'ER_NEED_REPREPARE',
  'ER_READ_ONLY_MODE',
  'ER_SERVER_OFFLINE_MODE',
  'ER_CLIENT_INTERACTION_TIMEOUT',
  'CR_CONNECTION_ERROR',
  'CR_CONN_HOST_ERROR',
  'CR_SERVER_GONE_ERROR',
  'CR_SERVER_LOST',
  'POOL_CLOSED',
  'POOL_ENQUEUELIMIT',
  'POOL_NONEONLINE',
  'POOL_NOEXIST',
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
export const CONNECTION_ERRNOS: ReadonlySet<number> = new Set([
  1021,
  1037,
  1038,
  1040,
  1049,
  1053,
  1080,
  1081,
  1114,
  1152,
  1158,
  1159,
  1160,
  1161,
  1203,
  1226,
  1290,
  1615,
  1836,
  2002,
  2003,
  2006,
  2013,
  3032,
  4031,
]);

/** The server sends one of these when it ends the session, whatever it was doing for it. */
export const SESSION_END_ERRNOS: ReadonlySet<number> = new Set([
  1053,
  1080,
  1152,
  1158,
  1159,
  1160,
  1161,
  1927,
  3032,
  4031,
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
