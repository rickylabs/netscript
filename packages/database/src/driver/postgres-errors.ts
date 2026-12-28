import { DbError } from '../contracts/error.ts';
import { classifySqlstate } from './classify-sqlstate.ts';
import {
  CONNECTION_DRIVER_CODES,
  DENO_CONNECTION_ERROR_NAMES,
  DRIZZLE_CONNECTION_LOST,
  TIMEOUT_DRIVER_CODES,
} from './postgres-codes.ts';

/** Names for the `DbError`, and whether row-level security was active. */
export interface PostgresErrorContext {
  /** Registered target. */
  readonly target?: string;
  /** Registered space. */
  readonly space?: string;
  /** Registered entity. */
  readonly entity?: string;
  /** Whether the statement ran under a tenant policy. */
  readonly rlsContext?: boolean;
}

function readProp(value: unknown, key: PropertyKey): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

function causes(error: unknown): readonly unknown[] {
  const chain: unknown[] = [];
  let current = error;
  while (current !== undefined && current !== null && !chain.includes(current)) {
    chain.push(current);
    if (chain.length === 8) break;
    current = readProp(current, 'cause');
  }
  return chain;
}

/** Its message holds the statement, which can contain any word. */
function isDrizzleQueryWrapper(entry: unknown): boolean {
  if (readProp(entry, 'name') === 'DrizzleQueryError') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' && message.startsWith('Failed query:');
}

function isTimeout(entry: unknown): boolean {
  const name = readProp(entry, 'name');
  if (name === 'AbortError' || name === 'TimeoutError' || name === 'TimedOut') return true;
  const code = readProp(entry, 'code');
  return typeof code === 'string' && TIMEOUT_DRIVER_CODES.has(code);
}

function isConnectionLost(entry: unknown): boolean {
  if (readProp(entry, DRIZZLE_CONNECTION_LOST) !== undefined) return true;
  const name = readProp(entry, 'name');
  if (typeof name === 'string' && DENO_CONNECTION_ERROR_NAMES.has(name)) return true;
  const code = readProp(entry, 'code');
  if (
    typeof code === 'string' &&
    (CONNECTION_DRIVER_CODES.has(code) || code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_'))
  ) {
    return true;
  }
  const message = readProp(entry, 'message');
  return name === 'InvalidData' && typeof message === 'string' &&
    /invalid peer certificate|tls|ssl|handshake/i.test(message);
}

const TIMEOUT_TEXT = /timed?\s*out|abort(?:ed)?|cancel(?:ed|led)?/i;
const CONNECTION_TEXT =
  /connection\s+(?:is\s+)?(?:lost|closed|terminated|ended|refused)|socket\s+(?:closed|ended|reset)|unexpected\s+eof|pool\s+is\s+closed|pool\s+(?:is\s+)?exhausted|too\s+many\s+connections|server\s+closed\s+the\s+connection|endpoint\s+(?:is|has\s+been)\s+disabled|tls\s+handshake|ssl\s+handshake/i;

function matchesText(chain: readonly unknown[], pattern: RegExp): boolean {
  return chain.some((entry) => {
    const message = readProp(entry, 'message');
    return typeof message === 'string' && !isDrizzleQueryWrapper(entry) && pattern.test(message);
  });
}

function hasRlsPolicyEvidence(entry: unknown): boolean {
  const routine = readProp(entry, 'routine');
  if (routine === 'check_enable_rls' || routine === 'ExecWithCheckOptions') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' && /row-level security policy/i.test(message);
}

/** What the server reported: the first entry of the chain with a SQLSTATE. */
function serverReport(chain: readonly unknown[]) {
  for (const entry of chain) {
    const code = readProp(entry, 'code');
    if (
      typeof code !== 'string' || CONNECTION_DRIVER_CODES.has(code) ||
      TIMEOUT_DRIVER_CODES.has(code)
    ) {
      continue;
    }
    const severity = readProp(entry, 'severity');
    const mapped = classifySqlstate(code, { severity, routine: readProp(entry, 'routine') });
    if (mapped) return { entry, sqlState: code, severity, mapped };
  }
  return undefined;
}

/** `postgres` calls the field `constraint_name`, the driver of Drizzle calls it `constraint`. */
function constraintOf(chain: readonly unknown[]): string | undefined {
  for (const entry of chain) {
    if (isDrizzleQueryWrapper(entry)) continue;
    for (const key of ['constraint', 'constraint_name']) {
      const name = readProp(entry, key);
      if (typeof name === 'string') return name;
    }
  }
  return undefined;
}

/**
 * Classify an error of a PostgreSQL driver, or of Drizzle around one. A SQLSTATE decides alone.
 * A text decides only when no error in the chain has a code.
 *
 * @param error Raw error of `drizzle-orm/postgres` or `postgres`.
 * @param context Names for the `DbError`.
 * @returns The `DbError`, or `undefined` when nothing identifies the failure.
 * @example
 * ```ts
 * import { classifyPostgresError } from '@netscript/database/driver';
 * const error = classifyPostgresError({ code: '23505' }, { target: 'main' });
 * ```
 */
export function classifyPostgresError(
  error: unknown,
  context: PostgresErrorContext = {},
): InstanceType<(typeof import('../contracts/error.ts'))['DbError']> | undefined {
  const chain = causes(error);
  const known = chain.find((entry) => entry instanceof DbError);
  if (known instanceof DbError) return known;

  const { target, space, entity } = context;
  const report = serverReport(chain);
  const constraint = constraintOf(chain);
  if (report) {
    const { entry, sqlState, mapped } = report;
    const denied = sqlState === '42501' && context.rlsContext && hasRlsPolicyEvidence(entry);
    return new DbError(denied ? 'db.rls.denied' : mapped, {
      target,
      space,
      entity,
      sqlState,
      constraint,
    });
  }

  const hasCode = chain.some((entry) => {
    const code = readProp(entry, 'code');
    return typeof code === 'string' && code !== '';
  });
  const lost = chain.some(isConnectionLost);
  const late = chain.some(isTimeout);
  const readsText = !hasCode && !lost && !late;
  if (late || (readsText && matchesText(chain, TIMEOUT_TEXT))) {
    return new DbError('db.connection.timeout', { target, space, entity });
  }
  if (lost || (readsText && matchesText(chain, CONNECTION_TEXT))) {
    return new DbError('db.connection.unavailable', { target, space, entity });
  }
  return undefined;
}

/**
 * Whether PostgreSQL answered a statement with an error and keeps the session. After `COMMIT` this
 * means that nothing was written. An error that ends the session (`FATAL`) says nothing about the
 * statement, because PostgreSQL can end a session whose `COMMIT` is already durable.
 *
 * @param error Raw error of `drizzle-orm/postgres` or `postgres`.
 * @returns `false` for a lost connection, a deadline and an error of the driver itself.
 * @example
 * ```ts
 * import { isPostgresRefusal } from '@netscript/database/driver';
 * isPostgresRefusal({ code: '55P03', severity: 'ERROR' }) === true;
 * ```
 */
export function isPostgresRefusal(error: unknown): boolean {
  const chain = causes(error);
  const report = serverReport(chain);
  if (!report || chain.some(isConnectionLost)) return false;
  const { severity, mapped } = report;
  if (typeof severity === 'string') return severity === 'ERROR';
  // Without a severity the code can come from the driver, which has its own `57014`.
  return mapped !== 'db.connection.unavailable' && mapped !== 'db.connection.timeout';
}
