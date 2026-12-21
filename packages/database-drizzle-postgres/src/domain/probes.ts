import { DbError } from '@netscript/database/contracts';

const ACTIVE_PROBES_KEY = '@netscript/async-context/active-store-probes';

/** Probe name registered by `@netscript/database` for active Promise transactions. */
export const DATABASE_TX_PROBE_NAME = '@netscript/database.transaction';

/** Probe name registered by `@netscript/database-drizzle-postgres/effect` for Effect transactions. */
export const EFFECT_TX_PROBE_NAME = '@netscript/database-drizzle-postgres.effect-transaction';

/** Minimal active-store probe contract shared across runtime boundaries. */
export interface ActiveStoreProbe {
  readonly name: string;
  isActive(): boolean;
}

function getProbeRegistry(createIfMissing: boolean): Set<unknown> | undefined {
  const key = Symbol.for(ACTIVE_PROBES_KEY);
  const existing: unknown = Reflect.get(globalThis, key);
  if (existing !== undefined) {
    if (!(existing instanceof Set)) throw new DbError('db.tx.context_mismatch');
    return existing;
  }
  if (!createIfMissing) return undefined;
  const registry = new Set<unknown>();
  if (!Reflect.set(globalThis, key, registry)) throw new DbError('db.tx.context_mismatch');
  return registry;
}

/** Idempotently register a singleton active-store probe on `globalThis`. */
export function registerActiveProbe(probe: ActiveStoreProbe): void {
  const registry = getProbeRegistry(true);
  registry?.add(probe);
}

/** Check whether any registered probe with the given name reports an active store. */
export function isActiveProbe(name: string): boolean {
  const registry = getProbeRegistry(false);
  if (!registry) return false;
  for (const entry of registry) {
    if (
      typeof entry === 'object' && entry !== null &&
      Reflect.get(entry, 'name') === name
    ) {
      const fn = Reflect.get(entry, 'isActive');
      if (typeof fn === 'function' && fn.call(entry) === true) return true;
    }
  }
  return false;
}

/** Fail closed if an incompatible ambient transaction runtime is currently active. */
export function assertNoActiveProbe(probeName: string, target?: string): void {
  if (isActiveProbe(probeName)) {
    throw new DbError('db.tx.context_mismatch', target ? { target } : undefined);
  }
}
