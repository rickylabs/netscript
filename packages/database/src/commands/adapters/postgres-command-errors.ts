import { CommandStoreError } from '../../../ports/command-store-error.ts';

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

const DRIVER_ADMISSION_CODES = new Set([
  'CONNECT_TIMEOUT',
  'CONNECTION_ENDED',
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
]);

const DB_ERROR_ADMISSION_CODES = new Set([
  'db.connection.timeout',
  'db.connection.unavailable',
]);

const DB_ERROR_SQLSTATE_MAP: ReadonlyMap<string, string> = new Map([
  ['db.tx.serialization_failure', '40001'],
  ['db.tx.deadlock_detected', '40P01'],
]);

function readProp(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

/** Authentic `postgres` (`postgres@4.3.0`) wire error shape (`name`, `severity`, 5-char SQLSTATE). */
function postgresWireCode(entry: unknown): string | undefined {
  if (!(entry instanceof Error)) return undefined;
  if (readProp(entry, 'name') !== 'PostgresError') return undefined;
  if (typeof readProp(entry, 'severity') !== 'string') return undefined;
  const code = readProp(entry, 'code');
  return typeof code === 'string' && SQLSTATE_PATTERN.test(code) ? code : undefined;
}

/** Authentic `@netscript/database/contracts` `DbError` shape (matched structurally across instances). */
function netscriptDbErrorCode(entry: unknown): string | undefined {
  if (!(entry instanceof Error)) return undefined;
  if (readProp(entry, 'name') !== 'DbError') return undefined;
  const code = readProp(entry, 'code');
  return typeof code === 'string' && code.startsWith('db.') ? code : undefined;
}

/** Authentic `postgres` driver connection/pool admission failure code. */
function isPostgresDriverAdmissionError(entry: unknown): boolean {
  if (!(entry instanceof Error)) return false;
  const code = readProp(entry, 'code');
  if (typeof code !== 'string' || !DRIVER_ADMISSION_CODES.has(code)) return false;
  const name = readProp(entry, 'name');
  // `postgres@4.3.0` sets `name === 'PostgresError'` or `Error` with explicit connection codes
  // (`CONNECT_TIMEOUT`, `CONNECTION_ENDED`, `CONNECTION_CLOSED`, `CONNECTION_DESTROYED`).
  return name === 'PostgresError' || name === 'Error';
}

/** Walk up to 4 `.cause` hops strictly through recognized database error wrappers. */
function unwrapRecognizedChain(error: unknown): readonly unknown[] {
  const seen = new Set<unknown>();
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && !seen.has(current) && chain.length <= 4) {
    seen.add(current);
    chain.push(current);
    const name = readProp(current, 'name');
    if (name === 'DrizzleQueryError' || name === 'DbError') {
      current = readProp(current, 'cause');
    } else {
      break;
    }
  }
  return chain;
}

/**
 * Extract the PostgreSQL 5-character SQLSTATE from an authentic PostgreSQL driver error
 * (`postgres` `PostgresError`, directly or wrapped in `DrizzleQueryError` / `DbError`) or
 * mapped `@netscript/database/contracts` `DbError`. Unnamed errors, Node errors (`EPERM`,
 * `EPIPE`), plain objects, and severity-less lookalikes return `undefined`.
 */
export function postgresCommandCode(error: unknown): string | undefined {
  const chain = unwrapRecognizedChain(error);
  for (const entry of chain) {
    const wire = postgresWireCode(entry);
    if (wire !== undefined) return wire;
  }
  for (const entry of chain) {
    const dbCode = netscriptDbErrorCode(entry);
    if (dbCode !== undefined) {
      const mapped = DB_ERROR_SQLSTATE_MAP.get(dbCode);
      if (mapped !== undefined) return mapped;
    }
  }
  return undefined;
}

function isPostgresAdmissionFailure(error: unknown): boolean {
  const chain = unwrapRecognizedChain(error);
  for (const entry of chain) {
    const dbCode = netscriptDbErrorCode(entry);
    if (dbCode !== undefined && DB_ERROR_ADMISSION_CODES.has(dbCode)) {
      return true;
    }
    if (isPostgresDriverAdmissionError(entry)) {
      return true;
    }
  }
  return false;
}

export function postgresCommandFailure(
  cause: unknown,
  phase: 'begin' | 'claim' | 'business' | 'flush' | 'complete' | 'commit',
): CommandStoreError {
  const code = postgresCommandCode(cause);
  // Only a failure before callback entry proves this transaction never ran business work.
  const admission = phase === 'begin' && code === undefined && isPostgresAdmissionFailure(cause);
  return new CommandStoreError({
    kind: 'store_failure',
    retryable: admission || code === '40001' || code === '40P01',
    phase,
  }, { cause });
}
