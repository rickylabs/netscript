/**
 * @module adapters/database/drizzle/migration-apply
 *
 * Unpinned vs pre-approved migration application orchestration for CLI control-plane commands.
 */

import { DbError } from '@netscript/database/contracts';

const MAX_STALE_PLAN_ATTEMPTS = 4;

/**
 * Apply pending migrations for a target:
 * - When `expectedDigest` is provided, preserves strict two-step pre-approved enforcement:
 *   `port.plan(target)` -> verify `plan.digest === expectedDigest` -> `beforeApply` ->
 *   `port.apply(plan, { expectedDigest })` with zero retries.
 * - When `expectedDigest` is omitted, prefers single-lock `port.applyLatest(target)` so
 *   concurrent migrators (including MySQL's `pending` DDL journal window) serialize cleanly
 *   under one target lock without observing an in-flight baseline.
 * - Falls back to bounded re-plan on `DbError('db.migration.stale_plan')` only for custom
 *   `MigrationPort` implementations that do not expose `applyLatest`.
 */
export async function applyLatestMigrationPlan<
  TPlan extends { readonly digest: string },
  TReceipt,
>(
  port: {
    plan(target: string): Promise<TPlan>;
    apply(
      plan: TPlan,
      options?: { readonly expectedDigest?: string },
    ): Promise<TReceipt>;
    applyLatest?(target: string): Promise<TReceipt>;
  },
  target: string,
  options: {
    readonly expectedDigest?: string;
    readonly beforeApply?: () => Promise<void>;
    readonly maxAttempts?: number;
  } = {},
): Promise<{
  readonly plan?: TPlan;
  readonly receipt: TReceipt;
  readonly attempts: number;
}> {
  if (options.expectedDigest !== undefined) {
    const plan = await port.plan(target);
    if (plan.digest !== options.expectedDigest) {
      throw new DbError('db.migration.digest_mismatch', { target });
    }
    await options.beforeApply?.();
    const receipt = await port.apply(plan, { expectedDigest: options.expectedDigest });
    return { plan, receipt, attempts: 1 };
  }

  if (typeof port.applyLatest === 'function') {
    await options.beforeApply?.();
    const receipt = await port.applyLatest(target);
    return { receipt, attempts: 1 };
  }

  const maxAttempts = Math.max(1, options.maxAttempts ?? MAX_STALE_PLAN_ATTEMPTS);
  let beforeApplyRan = false;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const plan = await port.plan(target);
    if (!beforeApplyRan) {
      await options.beforeApply?.();
      beforeApplyRan = true;
    }
    try {
      const receipt = await port.apply(plan, {});
      return { plan, receipt, attempts: attempt };
    } catch (error) {
      if (
        attempt < maxAttempts &&
        error instanceof DbError &&
        error.code === 'db.migration.stale_plan'
      ) {
        continue;
      }
      throw error;
    }
  }
  throw new DbError('db.migration.stale_plan', { target });
}
