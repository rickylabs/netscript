/**
 * A transaction bridge for the stock generated Prisma 7 PostgreSQL client.
 *
 * The application owns the client, migrations, permissions and connection lifetime.
 * Importing and constructing this adapter opens no connections.
 *
 * @example
 * ```ts
 * import { prismaTransactions } from '@netscript/database/commands/prisma';
 * import { createPostgresCommandStore } from '@netscript/database/commands/postgres';
 * import type { PostgresCommandClient } from '@netscript/database/commands/postgres';
 * import type { PrismaTransactionPort } from '@netscript/database/commands/prisma';
 * declare const prisma: PrismaTransactionPort<PostgresCommandClient>;
 * const store = createPostgresCommandStore(prismaTransactions(prisma), { transactionTimeoutMs: 5000 });
 * ```
 * @module
 */
import type { IsolationLevel, TransactionOptions } from '../../../ports/database-client.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';

export type { IsolationLevel, PostgresCommandClient, TransactionOptions };

/** PostgreSQL supports all shared transaction options except SQL Server's Snapshot isolation. */
export type PrismaTransactionOptions = Omit<TransactionOptions, 'isolationLevel'> & {
  isolationLevel?: Exclude<TransactionOptions['isolationLevel'], 'Snapshot'>;
};

/** Interactive PostgreSQL overload shared by the generated root and the guarded bridge. */
export interface PrismaTransactionPort<T> {
  /** Resolve after physical commit or reject after rollback. */
  $transaction<R>(work: (tx: T) => Promise<R>, options?: PrismaTransactionOptions): Promise<R>;
}

/** Generated callback delegates and bound SQL, excluding root and internal operations. */
export type PrismaTransactionClient<T> = {
  [
    K in keyof T as K extends '$queryRaw' | '$executeRaw' | '$queryRawUnsafe' | '$executeRawUnsafe'
      ? K
      : K extends string
        ? K extends `$${string}` | `_${string}` | keyof typeof Object.prototype | 'then' ? never : K
      : never
  ]: K extends `$${string}` ? T[K]
    : Omit<T[K], symbol | `$${string}` | `_${string}` | keyof typeof Object.prototype | 'then'>;
};

/**
 * Bind a stock generated Prisma PostgreSQL root to command transactions.
 *
 * Model delegates and raw SQL methods retain their generated signatures. Await queries
 * inside the callback. Nested transactions, extensions, lifecycle methods, parent and
 * internal handles are unavailable. This is a trusted application boundary, not a sandbox.
 *
 * @example
 * ```ts
 * import { prismaTransactions, type PrismaTransactionPort } from '@netscript/database/commands/prisma';
 * import type { PostgresCommandClient } from '@netscript/database/commands/postgres';
 * function bind<T extends PostgresCommandClient>(prisma: PrismaTransactionPort<T>) {
 *   return prismaTransactions(prisma);
 * }
 * ```
 */
export function prismaTransactions<T extends PostgresCommandClient>(
  root: PrismaTransactionPort<T>,
): PrismaTransactionPort<PrismaTransactionClient<T>> {
  checkStockClient(root);
  if (Reflect.get(root, Symbol.for('prisma.client.transaction.scope_context')) !== undefined) {
    throw new TypeError('prismaTransactions requires a root client, not a nested transaction');
  }
  return {
    $transaction(work, options) {
      const isolation = options?.isolationLevel;
      if (
        isolation !== undefined &&
        !['ReadCommitted', 'ReadUncommitted', 'RepeatableRead', 'Serializable'].includes(isolation)
      ) {
        throw new TypeError('PostgreSQL isolation unsupported');
      }
      let entered = false;
      return root.$transaction(async (tx) => {
        if (entered) throw new TypeError('transaction callback reentry refused');
        entered = true;
        if (Object.is(tx, root) || typeof Reflect.get(tx, '$connect') === 'function') {
          throw new TypeError('root client refused');
        }
        checkStockClient(tx);
        return await invoke(tx, work);
      }, options);
    },
  };
}

// Prisma 7.10 exposes its merged extension list on both clients. Extension
// methods may close over the root, so a name filter alone cannot support them.
function checkStockClient(client: object): void {
  const provider: unknown = Reflect.get(client, '_activeProvider');
  if (provider !== undefined && provider !== 'postgresql') {
    throw new TypeError('prismaTransactions requires a PostgreSQL client');
  }
  const extensions: unknown = Reflect.get(client, '_extensions');
  if (extensions === undefined && Reflect.get(client, '_clientVersion') === undefined) return;
  if (typeof extensions === 'object' && extensions !== null) {
    const empty: unknown = Reflect.get(extensions, 'isEmpty');
    if (typeof empty === 'function' && Reflect.apply(empty, extensions, []) === true) return;
  }
  throw new TypeError('prismaTransactions requires a stock Prisma client without extensions');
}

const sqlMethods = new Set(['$queryRaw', '$queryRawUnsafe', '$executeRaw', '$executeRawUnsafe']);

function hidden(key: PropertyKey): boolean {
  return typeof key !== 'string' || key.startsWith('_') || key in Object.prototype ||
    key === 'then' ||
    (key.startsWith('$') && !sqlMethods.has(key));
}

const refuse = () => false;
const immutable = {
  set: refuse,
  defineProperty: refuse,
  deleteProperty: refuse,
  preventExtensions: refuse,
  setPrototypeOf: refuse,
};

/** Keep the generated delegate types while limiting calls to one callback lifetime. */
async function invoke<T extends PostgresCommandClient, R>(
  tx: T,
  work: (client: PrismaTransactionClient<T>) => Promise<R>,
): Promise<R> {
  let active = true;
  function check() {
    if (!active) throw new TypeError('inactive transaction client');
  }
  function guard<Target extends object>(target: object, client: boolean): Target {
    const bound = new Map<PropertyKey, unknown>();
    function read(key: PropertyKey): unknown {
      // Promise resolution can read "then" again after the callback has finished.
      if (hidden(key)) return undefined;
      check();
      if (bound.has(key)) return bound.get(key);
      const value = Reflect.get(target, key, target);
      if (typeof value === 'function') {
        bound.set(key, (...args: unknown[]) => {
          check();
          return callbackQuery(Reflect.apply(value, target, args));
        });
      } else if (client && value && typeof value === 'object') {
        // Prisma also exposes the unfiltered transaction through model.$parent.
        bound.set(key, guard(value, false));
      } else {
        return value;
      }
      return bound.get(key);
    }
    // Never install or freeze properties on Prisma's own proxy. It can forward
    // mutations to the root. The shadow stays empty and extensible.
    return new Proxy<Target>(Object.create(null), {
      ...immutable,
      get: (_, key) => read(key),
      getPrototypeOf: () => null,
      has: (_, key) => !hidden(key) && Reflect.has(target, key),
      ownKeys: () => Reflect.ownKeys(target).filter((key) => !hidden(key)),
      getOwnPropertyDescriptor(_, key) {
        if (hidden(key)) return undefined;
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (!descriptor) return undefined;
        return { configurable: true, enumerable: descriptor.enumerable, get: () => read(key) };
      },
    });
  }
  try {
    return await work(guard<PrismaTransactionClient<T>>(tx, true));
  } finally {
    active = false;
  }
}

// Prisma's root batch API can reassign a lazy query to a new transaction.
// Forward normal promise operations and fluent relations and refuse reassignment at the batch boundary.
function callbackQuery(result: unknown): unknown {
  if (
    !result || typeof result !== 'object' ||
    Reflect.get(result, Symbol.toStringTag) !== 'PrismaPromise'
  ) return result;
  const query = result;
  function rejectBatch(): never {
    throw new TypeError(
      '[netscript.command.prisma] callback query cannot join another transaction',
    );
  }
  function read(key: PropertyKey) {
    if (key === Symbol.toStringTag) return 'PrismaPromise';
    if (key === 'requestTransaction') return rejectBatch;
    if (key === 'toString') return Object.prototype.toString;
    if (typeof key !== 'string' || key in Object.prototype || key.startsWith('_')) return;
    const fn = Reflect.get(query, key);
    if (typeof fn !== 'function') return;
    // Do not forward extra arguments. Prisma accepts a transaction as a hidden argument.
    if (key === 'then') {
      return (resolve: unknown, reject: unknown) => Reflect.apply(fn, result, [resolve, reject]);
    }
    if (key === 'catch' || key === 'finally') {
      return (handler: unknown) => Reflect.apply(fn, result, [handler]);
    }
    return (...args: unknown[]) => callbackQuery(Reflect.apply(fn, result, args));
  }
  return new Proxy(Object.create(null), {
    ...immutable,
    get: (_, key) => read(key),
    has: (_, key) => read(key) !== undefined,
  });
}
