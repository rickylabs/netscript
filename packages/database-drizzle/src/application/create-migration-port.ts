import { DbError } from '@netscript/database/contracts';
import type { MigrationPort } from '@netscript/database/ports';
import { identifier } from '../domain/order.ts';
import { planContent, planDigest, snapshotPlan } from '../domain/migration-plan.ts';
import type { MigrationRegistration, MigrationSpace } from '../ports/migration-store.ts';
import { approvals, preflight } from './migration-extensions.ts';
import { mismatch, observe, review, selection, stale } from './migration-baseline.ts';

function cancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Migration cancelled.', 'AbortError');
}

/**
 * Bind a migration port to one registered target.
 * The adapter must provide durable commits and an exclusive target lock.
 * @param registration Operator policy, space metadata and a storage adapter.
 * @returns The kernel migration interface.
 * @example
 * ```ts
 * import { createMigrationPort, type MigrationRegistration } from '@netscript/database-drizzle/migrations';
 * async function inspect(config: MigrationRegistration) {
 *   return await createMigrationPort(config).plan(config.target);
 * }
 * ```
 */
export function createMigrationPort(registration: MigrationRegistration): MigrationPort {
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
          const applied: string[] = [];
          checkTarget(approved.target);
          cancelled(signal);
          try {
            for (const install of live.install) {
              cancelled(signal);
              await session.install(install, signal);
            }
            for (const step of live.pending) {
              cancelled(signal);
              await session.commit(step, signal);
              applied.push(step.namespace + '.' + step.id);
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
            planDigest: approved.digest,
            applied: Object.freeze(applied),
          });
        }, signal);
      } catch (error) {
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
