/** Signal- and lifecycle-owned database disposal for the service builder. @module */
import type { DbContext } from '../types.ts';

/** Minimal database lifecycle contract supporting `close()` and `AsyncDisposable`. */
export type ServiceDatabaseResource =
  | { readonly close: () => Promise<void> }
  | { readonly [Symbol.asyncDispose]: () => Promise<void> };

/** Record already-acquired clients, deduplicating multi-database aliases by identity. */
export function registerServiceDatabases(
  resources: Set<ServiceDatabaseResource>,
  database: DbContext,
): void {
  if (isDatabaseResource(database)) resources.add(database);
  else {
    for (const value of Object.values(database)) {
      if (isDatabaseResource(value)) resources.add(value);
    }
  }
}

/** Attempt every registered database close/dispose exactly once, including when another fails. */
export async function disconnectServiceDatabases(
  resources: Set<ServiceDatabaseResource>,
): Promise<void> {
  const clients = [...resources];
  resources.clear();
  const results = await Promise.allSettled(
    clients.map(async (client) => await disposeResource(client)),
  );
  const failures = results.filter((result): result is PromiseRejectedResult =>
    result.status === 'rejected'
  );
  if (failures.length) {
    throw new AggregateError(failures.map((result) => result.reason), 'Database cleanup failed.');
  }
}

async function disposeResource(client: ServiceDatabaseResource): Promise<void> {
  if (typeof Reflect.get(client, 'close') === 'function') {
    await (client as { readonly close: () => Promise<void> }).close();
    return;
  }
  await (client as AsyncDisposable)[Symbol.asyncDispose]();
}

function isDatabaseResource(value: unknown): value is ServiceDatabaseResource {
  return typeof value === 'object' && value !== null && (
    typeof Reflect.get(value, 'close') === 'function' ||
    typeof Reflect.get(value, Symbol.asyncDispose) === 'function'
  );
}
