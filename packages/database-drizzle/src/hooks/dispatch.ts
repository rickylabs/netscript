import { DbError } from '@netscript/database/contracts';
import { dependencyOrder, identifier, physicalName, quotedName } from '../domain/order.ts';

/** Registered logical location of the work. */
export interface DbHookContext {
  /** Target identifier, never a connection string. */
  readonly target: string;
  /** Registered database space. */
  readonly space: string;
}

/** Structural facts supplied by the adapter without exposing SQL or parameters. */
export interface DbQueryContext extends DbHookContext {
  /** Operation selected by the builder. */
  readonly operation: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'OTHER';
  /** The space adopts the tables of `public`, so a collection can have any quoted name. */
  readonly adopted?: boolean;
  /** Registered table or view. */
  readonly collection: string;
  /** Whether the builder has a predicate. */
  readonly hasWhere: boolean;
  /** Maximum rows requested, if bounded. */
  readonly limit?: number;
  /** Elapsed milliseconds on completion. */
  readonly durationMs?: number;
}

/** Query policy executed synchronously inside the adapter. */
export interface DbQueryInterceptor {
  /** Return false to deny execution before sending any bytes. */
  beforeQuery?(ctx: DbQueryContext): false | void;
  /** Observe a successful query. */
  afterQuery?(ctx: DbQueryContext): void;
  /** Observe failure without receiving driver errors. */
  onError?(ctx: DbQueryContext): void;
}

/** Observe new connections before the adapter lends them out. */
export interface DbConnectionObserver {
  /** Complete initialization or reject the connection. */
  onConnect?(ctx: DbHookContext): Promise<void>;
}

/** Observe a known transaction outcome without changing it. */
export interface DbTransactionObserver {
  /** Runs only after commit acknowledgement. */
  afterCommit?(ctx: DbHookContext): Promise<void>;
  /** Runs only after a confirmed rollback. */
  afterRollback?(ctx: DbHookContext): Promise<void>;
}

/** Observe reviewed migrations at the execution boundary. */
export interface DbMigrationObserver {
  /** Reject to prevent migration. */
  beforeMigrate?(ctx: DbHookContext): Promise<void>;
  /** Observe the durable result. */
  afterMigrate?(ctx: DbHookContext): Promise<void>;
}

/** Named registration resolved from a plugin manifest. */
export interface DbHookRegistration {
  /** Unique plugin hook identifier. */
  readonly name: string;
  /** Registrations that must run first. */
  readonly after?: readonly string[];
  /** Synchronous query policies. */
  readonly query?: DbQueryInterceptor;
  /** Initial connection setup. */
  readonly connection?: DbConnectionObserver;
  /** Terminal transaction notifications. */
  readonly transaction?: DbTransactionObserver;
  /** Migration checks and notifications. */
  readonly migration?: DbMigrationObserver;
}

/** Ordered dispatch with separate synchronous and asynchronous paths. */
export interface DbHooks {
  /** Run synchronous interceptors. A veto or invalid result throws immediately. */
  query(phase: keyof DbQueryInterceptor, ctx: DbQueryContext): void;
  /** Setup failures reject. Terminal notifications return failed names and continue. */
  observe(
    phase: keyof DbConnectionObserver | keyof DbTransactionObserver | keyof DbMigrationObserver,
    ctx: DbHookContext,
  ): Promise<readonly string[]>;
}

function nameOf(name: string): string {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_.-]{0,62}$/.test(name)) {
    throw new TypeError('Invalid hook identifier.');
  }
  return name;
}

function registration(item: DbHookRegistration) {
  const { name, after = [], query, connection, transaction, migration } = item;
  if (!Array.isArray(after)) throw new TypeError('Expected hook dependencies.');
  const parents = Array.from(after, nameOf);
  if (new Set(parents).size !== parents.length) throw new TypeError('Duplicate hook dependency.');
  return {
    name: nameOf(name),
    parents,
    query: {
      beforeQuery: query?.beforeQuery?.bind(query),
      afterQuery: query?.afterQuery?.bind(query),
      onError: query?.onError?.bind(query),
    },
    observe: {
      onConnect: connection?.onConnect?.bind(connection),
      beforeMigrate: migration?.beforeMigrate?.bind(migration),
      afterMigrate: migration?.afterMigrate?.bind(migration),
      afterCommit: transaction?.afterCommit?.bind(transaction),
      afterRollback: transaction?.afterRollback?.bind(transaction),
    },
  };
}

function location({ target, space }: DbHookContext): DbHookContext {
  return Object.freeze({ target: identifier(target), space: identifier(space) });
}

const operations = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'OTHER']);
const queryPhases = new Set(['beforeQuery', 'afterQuery', 'onError']);
const observerPhases = new Set([
  'onConnect',
  'afterCommit',
  'afterRollback',
  'beforeMigrate',
  'afterMigrate',
]);

function facts(input: DbQueryContext): DbQueryContext {
  const { operation, adopted, collection, hasWhere, limit, durationMs } = input;
  if (
    !operations.has(operation) || typeof hasWhere !== 'boolean' ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) ||
    (durationMs !== undefined && (!Number.isFinite(durationMs) || durationMs < 0))
  ) {
    throw new TypeError('Invalid query facts.');
  }
  return Object.freeze({
    ...location(input),
    operation,
    ...(adopted === true && { adopted }),
    collection: adopted === true ? quotedName(collection) : physicalName(collection),
    hasWhere,
    limit,
    durationMs,
  });
}

/**
 * Resolve each hook once and run dependencies first, breaking ties by name.
 * @param registrations Named hooks and their prerequisites.
 * @returns A dispatcher for the adapter's query and lifecycle phases.
 * @example
 * ```ts
 * import { createDbHooks } from '@netscript/database-drizzle/hooks';
 * const hooks = createDbHooks([{ name: 'guard', query: {
 *   beforeQuery(ctx) { return ctx.operation === 'DELETE' && !ctx.hasWhere ? false : undefined; },
 * } }]);
 * await hooks.observe('onConnect', { target: 'orders', space: 'store' });
 * ```
 */
export function createDbHooks(registrations: readonly DbHookRegistration[]): DbHooks {
  const hooks = dependencyOrder(
    Array.from(registrations, registration),
    (h) => h.name,
    (h) => h.parents,
  );
  return {
    query(phase, input) {
      if (!queryPhases.has(phase)) throw new TypeError('Invalid query phase.');
      const ctx = facts(input);
      for (const hook of hooks) {
        const result: unknown = hook.query[phase]?.(ctx);
        if (phase === 'beforeQuery' && result === false) throw new DbError('db.policy.denied');
        if (result !== undefined) {
          // Drain accidental async failures only on the contract violation path.
          void Promise.resolve(result).catch(() => {});
          throw new TypeError(
            'Query hooks must complete synchronously and return no value or veto.',
          );
        }
      }
    },
    async observe(phase, input) {
      if (!observerPhases.has(phase)) throw new TypeError('Invalid observer phase.');
      const ctx = location(input);
      const failed: string[] = [];
      for (const hook of hooks) {
        const callback = hook.observe[phase];
        if (!callback) continue;
        try {
          await callback(ctx);
        } catch {
          if (phase === 'beforeMigrate' || phase === 'onConnect') {
            throw new DbError('db.policy.denied');
          }
          failed.push(hook.name);
        }
      }
      return Object.freeze(failed);
    },
  };
}
