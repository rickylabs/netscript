import { DbError } from '@netscript/database/contracts';
import type { DbOperations, MigrationPort } from '@netscript/database/ports';
import { identifier } from '../domain/order.ts';
import { planContent, planDigest, snapshotPlan } from '../domain/migration-plan.ts';
import type {
  MigrationRegistration,
  MigrationSession,
  MigrationSpace,
} from '../ports/migration-store.ts';
import { approvals, preflight } from './migration-extensions.ts';
import { mismatch, observe, review, selection, stale } from './migration-baseline.ts';

function cancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Migration cancelled.', 'AbortError');
}

/**
 * Extended Drizzle migration port adding single-lock `applyLatest` for interactive or automatic
 * runs while preserving strict two-step `plan()` + `apply(approvedPlan)` on `MigrationPort`.
 */
export interface DrizzleMigrationPort extends MigrationPort {
  /**
   * Plan and apply pending migrations under a single adapter-owned target lock.
   * Intended for interactive or automatic runs without a pre-approved plan digest.
   * Pre-approved deployments MUST use `plan()` followed by `apply(plan, { expectedDigest })`.
   */
  applyLatest(
    target: string,
    spaceIds?: readonly string[],
    options?: { readonly signal?: AbortSignal },
  ): Promise<DbOperations.MigrationReceipt>;
}

/**
 * Bind a migration port to one registered target.
 * The adapter must provide durable commits and an exclusive target lock.
 * @param registration Operator policy, space metadata and a storage adapter.
 * @returns The kernel migration interface extended with single-lock `applyLatest`.
 * @example
 * ```ts
 * import { createMigrationPort, type MigrationRegistration } from '@netscript/database-drizzle/migrations';
 * async function inspect(config: MigrationRegistration) {
 *   return await createMigrationPort(config).plan(config.target);
 * }
 * ```
 */
export function createMigrationPort(
  registration: MigrationRegistration,
): DrizzleMigrationPort {
  const { store, spaces, approvedExtensions = [], target } = registration;
  const select = selection(spaces);
  const allowed = approvals(approvedExtensions);
  identifier(target);
  if (select()[0].dialect !== 'postgres' && allowed.size > 0) {
    throw new DbError('db.capability.unsupported', { target });
  }
  function checkTarget(value: string) {
    if (value !== target || store.target !== target) stale();
  }
  checkTarget(target);

  // A lost acknowledgment requires a new observation even if nothing committed.
  let generation = 0;
  let uncertain: readonly MigrationSpace[] | undefined;

  async function commitLive(
    session: MigrationSession,
    selected: readonly MigrationSpace[],
    live: Awaited<ReturnType<typeof review>>,
    planDigestValue: string,
    signal?: AbortSignal,
  ): Promise<DbOperations.MigrationReceipt> {
    const applied: string[] = [];
    const alreadyBuilt: string[] = [];
    checkTarget(target);
    cancelled(signal);
    try {
      for (const install of live.install) {
        cancelled(signal);
        await session.install(install, signal);
      }
      for (const step of live.pending) {
        cancelled(signal);
        const id = step.namespace + '.' + step.id;
        if (await session.commit(step, signal) === 'already-built') alreadyBuilt.push(id);
        applied.push(id);
      }
    } catch (error) {
      if (error instanceof DbError && error.code === 'db.tx.unknown_commit_outcome') {
        uncertain = selected;
        generation++;
      }
      throw error;
    }
    return Object.freeze({
      target,
      planDigest: planDigestValue,
      applied: Object.freeze(applied),
      ...(alreadyBuilt.length ? { alreadyBuilt: Object.freeze(alreadyBuilt) } : {}),
    });
  }

  async function handleCommitError(
    error: unknown,
    selected: readonly MigrationSpace[],
    start: number,
  ): Promise<never> {
    if (error instanceof DbError && error.code === 'db.tx.unknown_commit_outcome') {
      if (start === generation) {
        uncertain = selected;
        generation++;
      }
      // The failed session may be unusable. Inspect via a new reader after release.
      try {
        await review(target, selected, allowed, store);
      } catch { /* Preserve the uncertain outcome. */ }
    }
    throw error;
  }

  return {
    async plan(name, ids) {
      checkTarget(name);
      const selected = select(ids);
      const start = generation;
      const { plan } = await review(target, selected, allowed, store);
      if (generation !== start) stale();
      if (uncertain && uncertain.every((s) => selected.includes(s))) uncertain = undefined;
      return plan;
    },
    async apply(input, options = {}) {
      const { signal, expectedDigest } = options;
      cancelled(signal);
      let approved;
      try {
        approved = snapshotPlan(input);
      } catch {
        return mismatch();
      }
      checkTarget(approved.target);
      const selected = select(approved.spaceIds);
      const start = generation;
      if (uncertain) stale();
      if (expectedDigest !== undefined && expectedDigest !== approved.digest) mismatch();
      if (await planDigest(approved) !== approved.digest) mismatch();
      cancelled(signal);
      try {
        return await store.withLock(async (session) => {
          if (uncertain || start !== generation) stale();
          cancelled(signal);
          checkTarget(approved.target);
          const live = await review(target, selected, allowed, session);
          if (live.plan.baselineDigest !== approved.baselineDigest) stale();
          if (
            live.plan.digest !== approved.digest ||
            planContent(live.plan) !== planContent(approved) ||
            (expectedDigest !== undefined && expectedDigest !== live.plan.digest)
          ) mismatch();
          return await commitLive(session, selected, live, approved.digest, signal);
        }, signal);
      } catch (error) {
        return await handleCommitError(error, selected, start);
      }
    },
    async applyLatest(name, ids, options = {}) {
      const { signal } = options;
      cancelled(signal);
      checkTarget(name);
      const selected = select(ids);
      const start = generation;
      if (uncertain) stale();
      try {
        return await store.withLock(async (session) => {
          if (uncertain || start !== generation) stale();
          cancelled(signal);
          checkTarget(name);
          const live = await review(target, selected, allowed, session);
          return await commitLive(session, selected, live, live.plan.digest, signal);
        }, signal);
      } catch (error) {
        return await handleCommitError(error, selected, start);
      }
    },
    async verifyNoDrift(name, ids) {
      checkTarget(name);
      const selected = select(ids);
      const changed: string[] = [];
      for (const space of selected) {
        try {
          const state = await observe(store, space);
          const extensions = await preflight([space], allowed, store);
          if (!state.matches || extensions.install.length) changed.push(space.id);
        } catch (error) {
          if (
            !(error instanceof DbError) ||
            !['db.migration.digest_mismatch', 'db.migration.stale_plan', 'db.policy.denied']
              .includes(error.code)
          ) throw error;
          changed.push(space.id);
        }
      }
      return Object.freeze({ target, changedSpaces: Object.freeze(changed) });
    },
  };
}
