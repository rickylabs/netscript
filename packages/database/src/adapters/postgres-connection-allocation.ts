/** Deployment-wide PostgreSQL connection budget, including rolling replacements. */
export interface ConnectionPlan {
  /** Maximum connections across every role, including the reserve. */
  readonly total: number;
  /** Number of simultaneous web pools. Each isolate with a private pool counts once. */
  readonly web: number;
  /** Number of dedicated relay pools. A relay sharing a web pool adds zero. */
  readonly relays: number;
  /** Combined relay allowance. Defaults to one per relay, or all available slots without web pools. */
  readonly relayTotal?: number;
  /** Slots outside the pools, for example a dedicated listener. Defaults to zero. */
  readonly reserve?: number;
}

/** Immutable pool maxima in zero-based supervisor order. */
export interface Allocation {
  /** One limit per web pool. */
  readonly web: readonly number[];
  /** One limit per dedicated relay pool. */
  readonly relays: readonly number[];
  /** Return the poolSize for a known owner. Throws RangeError for an invalid role or index. */
  readonly limitFor: (role: 'web' | 'relay', index: number) => number;
}

function split(slots: number, owners: number): readonly number[] {
  if (owners === 0) return Object.freeze([]);
  const extra = slots % owners;
  const base = (slots - extra) / owners;
  return Object.freeze(Array.from({ length: owners }, (_, i) => base + (i < extra ? 1 : 0)));
}

/**
 * Divide a deployment budget among 1–1,024 simultaneous PostgreSQL pool owners.
 *
 * Each owner gets at least one slot. Lower indices within a role get any remainder.
 * Count overlapping replicas and assign each owner a unique index before opening pools.
 * This calculation opens no connections and does not coordinate other processes.
 *
 * @param plan - Shared topology and connection limits in whole slots.
 * @returns Frozen maxima for use with PostgresConnectionOptions.poolSize.
 * @throws {RangeError} If a count is invalid or the budget cannot satisfy the plan.
 * @example
 * ```ts
 * import { allocateConnections } from '@netscript/database/adapters/postgres';
 * const limits = allocateConnections({ total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 1 });
 * const poolSize = limits.limitFor('web', 0); // 8
 * ```
 */
export function allocateConnections(plan: ConnectionPlan): Allocation {
  if (plan === null || typeof plan !== 'object') throw new RangeError('Expected a connection plan');
  const { total, web, relays, reserve = 0 } = plan;
  for (const [name, value] of Object.entries({ total, web, relays, reserve })) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a nonnegative safe integer`);
    }
  }
  if (total === 0) throw new RangeError('total must be positive');
  if (web > 1024 || relays > 1024 - web || web + relays === 0) {
    throw new RangeError('Expected 1–1024 simultaneous pool owners');
  }
  const available = total - reserve;
  if (available < web + relays) {
    throw new RangeError('Budget must leave at least one slot for each pool after reserve');
  }
  const { relayTotal = web === 0 ? available : relays } = plan;
  if (!Number.isSafeInteger(relayTotal) || relayTotal < 0) {
    throw new RangeError('relayTotal must be a nonnegative safe integer');
  }
  if ((relays === 0 && relayTotal !== 0) || (web === 0 && relayTotal !== available)) {
    throw new RangeError('Cannot assign slots to an absent role. Use reserve for unused slots.');
  }
  if (relayTotal < relays || relayTotal > available - web) {
    throw new RangeError('relayTotal must leave at least one slot for each web and relay pool');
  }

  const webLimits = split(available - relayTotal, web);
  const relayLimits = split(relayTotal, relays);
  return Object.freeze({
    web: webLimits,
    relays: relayLimits,
    limitFor(role: 'web' | 'relay', index: number): number {
      if (role !== 'web' && role !== 'relay') throw new RangeError('Expected web or relay role');
      const limits = role === 'web' ? webLimits : relayLimits;
      if (!Number.isSafeInteger(index) || index < 0 || index >= limits.length) {
        throw new RangeError(`Invalid ${role} pool index for ${limits.length} owners`);
      }
      return limits[index];
    },
  });
}
