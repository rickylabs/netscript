import type { DbErrorCode } from '@netscript/database/contracts';
import { identifier, physicalName } from '../domain/order.ts';
import type { SpaceDialect } from '../domain/space.ts';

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
        collection: physicalName(collection),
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

// An adapter reports a failure as a `DbError` with one of these codes.
const codes: readonly DbErrorCode[] = [
  'db.query.not_found',
  'db.constraint.unique',
  'db.constraint.foreign_key',
  'db.constraint.check',
  'db.tx.serialization_failure',
  'db.tx.deadlock_detected',
  'db.tx.context_mismatch',
  'db.tx.unknown_commit_outcome',
  'db.connection.unavailable',
  'db.connection.timeout',
  'db.rls.denied',
  'db.policy.denied',
  'db.capability.unsupported',
  'db.migration.stale_plan',
  'db.migration.digest_mismatch',
];
const failures = new Map<string, DbErrorCode>([
  ...codes.map((code) => [code, code] as const),
  ['23505', 'db.constraint.unique'],
  ['23503', 'db.constraint.foreign_key'],
  ['23514', 'db.constraint.check'],
  ['23502', 'db.constraint.check'],
  ['40001', 'db.tx.serialization_failure'],
  ['40P01', 'db.tx.deadlock_detected'],
  ['42501', 'db.policy.denied'],
  ...['08000', '08001', '08003', '08006', '08007', '57P01', '57P02', '57P03']
    .map((state) => [state, 'db.connection.unavailable'] as const),
  // Socket and driver codes of a lost or refused connection.
  ...[
    'ECONNRESET',
    'ECONNREFUSED',
    'EPIPE',
    'ENOTFOUND',
    'EHOSTUNREACH',
    'PROTOCOL_CONNECTION_LOST',
    'ESOCKET',
    'ECONNCLOSED',
  ].map((code) => [code, 'db.connection.unavailable'] as const),
  ['57014', 'db.connection.timeout'],
  ['QUERY_TIMEOUT', 'db.connection.timeout'],
]);

export function classify(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    try {
      const code: unknown = Object.getOwnPropertyDescriptor(error, 'code')?.value;
      if (typeof code === 'string') return failures.get(code) ?? 'unknown';
    } catch {
      // Inaccessible driver metadata carries no usable classification.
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
