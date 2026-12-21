import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '../contracts/error.ts';
import type { DbTransactionHandle } from '../ports/kernel.ts';

/** Identity established by a verified server boundary. */
export interface DbExecutionContext {
  /** Verified tenant. RLS adapters require this before checkout. */
  readonly tenantId?: string;
  /** Verified actor responsible for the operation. */
  readonly actorId?: string;
}

interface Binding {
  readonly identity: DbExecutionContext;
  live: boolean;
}

const identities = new AsyncLocalStorage<Binding>();
export const transactions: AsyncLocalStorage<DbTransactionHandle> = new AsyncLocalStorage();

// Follow the RFC 0011 protocol without importing the service or its transport runtime.
const probes = [
  { name: '@netscript/database.execution', isActive: () => identities.getStore() !== undefined },
  {
    name: '@netscript/database.transaction',
    isActive: () => transactions.getStore() !== undefined,
  },
];

export function registerProbes(): void {
  const key = Symbol.for('@netscript/async-context/active-store-probes');
  const existing: unknown = Reflect.get(globalThis, key);
  const registry = existing ?? new Set();
  if (!(registry instanceof Set) || (!existing && !Reflect.set(globalThis, key, registry))) {
    throw new DbError('db.tx.context_mismatch');
  }
  for (const probe of probes) registry.add(probe);
}

/**
 * Read the current immutable identity. A task that outlives its binding cannot reuse it.
 * @returns The active identity or undefined outside a request.
 * @example
 * ```ts
 * import { currentDbExecutionContext } from '@netscript/database/runtime';
 * const tenant = currentDbExecutionContext()?.tenantId;
 * ```
 */
export function currentDbExecutionContext(): DbExecutionContext | undefined {
  const binding = identities.getStore();
  if (binding && !binding.live) throw new DbError('db.tx.context_mismatch');
  return binding?.identity;
}

/**
 * Bind verified identity for one server operation. Start independent requests at a clean async root.
 * @param context Tenant and actor from the authenticated principal.
 * @param work The operation that owns this request lifetime.
 * @returns The operation's result.
 * @example
 * ```ts
 * import { withDbExecutionContext } from '@netscript/database/runtime';
 * await withDbExecutionContext({ tenantId: 'a' }, () => Promise.resolve('done'));
 * ```
 */
export async function withDbExecutionContext<T>(
  context: DbExecutionContext,
  work: () => Promise<T>,
): Promise<T> {
  if (transactions.getStore() || identities.getStore()) throw new DbError('db.tx.context_mismatch');
  const { tenantId, actorId } = context;
  for (const id of [tenantId, actorId]) {
    if (id !== undefined && (typeof id !== 'string' || !id.trim() || id.includes('\0'))) {
      throw new DbError('db.rls.denied');
    }
  }
  const binding: Binding = { identity: Object.freeze({ tenantId, actorId }), live: true };
  registerProbes();
  try {
    return await identities.run(binding, work);
  } finally {
    binding.live = false;
  }
}
