import type { DbErrorCode } from '@netscript/database/contracts';
import { identifier, physicalName, quotedName } from '../domain/order.ts';
import type { SpaceDialect } from '../domain/space.ts';
import { classifySqlstate } from '../application/classify-sqlstate.ts';

/** Trusted registration for one logical query shape. */
export interface DbOperation {
  /** Key used by the adapter. */
  readonly name: string;
  /** Logical space. */
  readonly space: string;
  /** Physical schema. */
  readonly namespace: string;
  /** Physical table or view. */
  readonly collection: string;
  /** Bounded command, independent of SQL text. */
  readonly operation: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'MERGE' | 'CALL' | 'OTHER';
}

/** Request-local facts recorded on a span and excluded from metric labels. */
export interface DbQueryScope {
  /** Whether tenant policy is active. */
  readonly rlsActive: boolean;
  /** Live transaction nesting depth. */
  readonly txDepth: number;
  /** Explicit request parent. Defaults to the active context at dispatch. */
  readonly parent?: ReturnType<(typeof import('@opentelemetry/api'))['context']['active']>;
  /** SQL text of the query. In development its span carries the text without the values. */
  readonly statement?: string;
  /** Engine that reads the statement. Without it the span carries no text. */
  readonly dialect?: SpaceDialect;
}

/** Filtered record delivered to a structured log sink. */
export interface DbQueryRecord {
  /** Registered logical target. */
  readonly target: string;
  /** Registered space. */
  readonly space: string;
  /** Parameter-free operation and collection. */
  readonly summary: string;
  /** Measured elapsed time in milliseconds. */
  readonly durationMs: number;
  /** Bounded classification on failure. */
  readonly errorType?: string;
}

const commands = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'CALL', 'OTHER']);

export function registry(operations: readonly DbOperation[]): (name: string) => DbOperation {
  const entries = new Map<string, DbOperation>();
  for (const { name, space, namespace, collection, operation } of operations) {
    if (
      typeof name !== 'string' || !/^[a-z][a-z0-9_.-]{0,95}$/.test(name) ||
      entries.has(name) || !commands.has(operation)
    ) {
      throw new TypeError('Invalid or duplicate operation.');
    }
    entries.set(
      name,
      Object.freeze({
        name,
        space: identifier(space),
        namespace: physicalName(namespace),
        // Only an adopted space owns `public`, and its tables can have any quoted name.
        collection: namespace === 'public' ? quotedName(collection) : physicalName(collection),
        operation,
      }),
    );
  }
  return (name) => {
    const entry = entries.get(name);
    if (!entry) throw new TypeError('Unknown database operation.');
    return entry;
  };
}

const SYSTEMS: Readonly<Record<SpaceDialect, string>> = Object.freeze({
  postgres: 'postgresql',
  mysql: 'mysql',
  mssql: 'microsoft.sql_server',
  sqlite: 'sqlite',
  turso: 'sqlite',
});

/** Resolve the OpenTelemetry `db.system.name` value for a NetScript SQL dialect. */
export function dbSystemName(dialect: SpaceDialect): string {
  if (typeof dialect !== 'string' || !Object.hasOwn(SYSTEMS, dialect)) {
    throw new TypeError('Unknown database dialect.');
  }
  return SYSTEMS[dialect];
}

// An adapter reports a failure as a `DbError` with one of these codes.
const codes = Object.keys(
  {
    'db.query.not_found': true,
    'db.query.invalid_input': true,
    'db.query.failed': true,
    'db.constraint.unique': true,
    'db.constraint.foreign_key': true,
    'db.constraint.check': true,
    'db.tx.serialization_failure': true,
    'db.tx.deadlock_detected': true,
    'db.tx.context_mismatch': true,
    'db.tx.unknown_commit_outcome': true,
    'db.connection.unavailable': true,
    'db.connection.timeout': true,
    'db.rls.denied': true,
    'db.rls.snapshot_filtered': true,
    'db.policy.denied': true,
    'db.capability.unsupported': true,
    'db.migration.stale_plan': true,
    'db.migration.digest_mismatch': true,
  } satisfies Record<DbErrorCode, true>,
) as readonly DbErrorCode[];
const failures = new Map<string, DbErrorCode>([
  ...codes.map((code) => [code, code] as const),
  ...[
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
    'EPROTO',
    'CONNECTION_ENDED',
    'CONNECTION_CLOSED',
    'CONNECTION_DESTROYED',
    'ECONNCLOSED',
  ].map((code) => [code, 'db.connection.unavailable'] as const),
  ['QUERY_TIMEOUT', 'db.connection.timeout'],
  ['CONNECT_TIMEOUT', 'db.connection.timeout'],
  ['ETIMEDOUT', 'db.connection.timeout'],
]);

function classifyEntry(entry: unknown): string | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined;
  try {
    const code: unknown = Object.getOwnPropertyDescriptor(entry, 'code')?.value;
    if (typeof code === 'string') {
      const direct = failures.get(code);
      if (direct) return direct;
      const routine: unknown = Object.getOwnPropertyDescriptor(entry, 'routine')?.value;
      return classifySqlstate(
        code,
        typeof routine === 'string' ? { routine } : undefined,
      );
    }
  } catch {
    // Inaccessible driver metadata carries no usable classification.
  }
  return undefined;
}

export function classify(error: unknown): string {
  let current: unknown = error;
  const seen = new Set<unknown>();
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth++) {
    if (seen.has(current)) break;
    seen.add(current);
    const classified = classifyEntry(current);
    if (classified !== undefined) return classified;
    try {
      current = Object.getOwnPropertyDescriptor(current, 'cause')?.value;
    } catch {
      break;
    }
  }
  return 'unknown';
}

export function labels(
  system: string,
  target: string,
  binding?: DbOperation,
  errorType?: string,
): Readonly<Record<string, string>> {
  return Object.freeze({
    'db.system.name': system,
    'netscript.db.target': target,
    ...(binding && { 'netscript.db.space': binding.space, 'db.operation.name': binding.operation }),
    ...(errorType && { 'error.type': errorType }),
  });
}

export function attributes(
  system: string,
  target: string,
  database: string,
  binding: DbOperation,
  scope: DbQueryScope,
  text?: string,
): Readonly<Record<string, string | number | boolean> & { 'db.query.summary': string }> {
  const { rlsActive, txDepth } = scope;
  if (typeof rlsActive !== 'boolean' || !Number.isSafeInteger(txDepth) || txDepth < 0) {
    throw new TypeError('Invalid query scope.');
  }
  return Object.freeze({
    ...labels(system, target, binding),
    'db.namespace': database + '.' + binding.namespace,
    'db.collection.name': binding.collection,
    'db.query.summary': binding.operation + ' ' + binding.collection,
    'netscript.db.rls_active': rlsActive,
    'netscript.db.tx_depth': txDepth,
    ...(text !== undefined && { 'db.query.text': text }),
  });
}
