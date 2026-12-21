import { DbError } from '@netscript/database/contracts';
import type { ExecutableMigrationPlan } from '@netscript/database/ports/operations';
import { migrationDigest, normalizeSql, validDigest } from '../domain/digest.ts';
import { localId, planDigest } from '../domain/migration-plan.ts';
import { dependencyOrder, distinct, identifier } from '../domain/order.ts';
import { adapterCommand, splitPostgresSql } from '../domain/split.ts';
import type {
  ApprovedExtension,
  ExtensionInstall,
  MigrationReader,
  MigrationSpace,
  MigrationStep,
} from '../ports/migration-store.ts';
import { preflight, requirement } from './migration-extensions.ts';

export function mismatch(): never {
  throw new DbError('db.migration.digest_mismatch');
}
export function stale(): never {
  throw new DbError('db.migration.stale_plan');
}

function register(item: MigrationSpace): MigrationSpace {
  const { id, namespace, dialect, adoptPublic = false, dependsOn, extensions, migrations } = item;
  identifier(id);
  if (dialect !== 'postgres') throw new DbError('db.capability.unsupported');
  if (
    typeof adoptPublic !== 'boolean' || id.startsWith('pg_') || id === 'information_schema' ||
    (id === 'public' && !adoptPublic) || namespace !== (adoptPublic ? 'public' : id) ||
    !Array.isArray(dependsOn) || !Array.isArray(extensions) || !Array.isArray(migrations)
  ) stale();
  const ids = new Set<string>();
  const requirements = Array.from(extensions, requirement);
  distinct(requirements.map((e) => e.name));
  return Object.freeze({
    id,
    namespace,
    dialect,
    adoptPublic,
    dependsOn: distinct(dependsOn),
    extensions: Object.freeze(requirements),
    migrations: Object.freeze(Array.from(migrations, ({ id, sql, digest }) => {
      localId(id);
      if (ids.has(id) || !validDigest(digest)) mismatch();
      ids.add(id);
      return Object.freeze({ id, sql: normalizeSql(sql), digest });
    })),
  });
}

export function selection(
  input: readonly MigrationSpace[],
): (ids?: readonly string[]) => readonly MigrationSpace[] {
  if (!Array.isArray(input) || !input.length) stale();
  const spaces = dependencyOrder(Array.from(input, register), (s) => s.id, (s) => s.dependsOn);
  distinct(spaces.map((s) => s.namespace));
  return (ids) => {
    if (ids === undefined) return spaces;
    if (!Array.isArray(ids) || !ids.length) stale();
    const requested = new Set(distinct(ids));
    const ordered = spaces.filter((s) => requested.has(s.id));
    if (
      ordered.length !== requested.size ||
      ordered.some((s) => s.dependsOn.some((dep) => !requested.has(dep)))
    ) stale();
    return ordered;
  };
}

export async function bundle(space: MigrationSpace): Promise<readonly MigrationStep[]> {
  const steps: MigrationStep[] = [];
  for (const { id, sql, digest } of space.migrations) {
    if (await migrationDigest(sql) !== digest) mismatch();
    const statements = splitPostgresSql(sql);
    if (!statements.length) mismatch();
    if (statements.some(adapterCommand)) throw new DbError('db.policy.denied');
    steps.push(Object.freeze({ namespace: space.namespace, id, digest, statements }));
  }
  return steps;
}

interface Observation {
  readonly tuple: readonly unknown[];
  readonly pending: readonly MigrationStep[];
  readonly matches: boolean;
}

export async function observe(
  reader: MigrationReader,
  space: MigrationSpace,
): Promise<Observation> {
  const steps = await bundle(space);
  const { catalogDigest, matchesSchema, journal } = await reader.inspect(space.namespace);
  if (
    !validDigest(catalogDigest) || typeof matchesSchema !== 'boolean' || !Array.isArray(journal)
  ) stale();
  const entries = Array.from(journal, ({ id, appliedAt, digest }, i) => {
    if (
      typeof appliedAt !== 'string' || !Number.isFinite(Date.parse(appliedAt)) ||
      !steps[i] || steps[i].id !== id
    ) stale();
    if (steps[i].digest !== digest) mismatch();
    return [id, appliedAt, digest];
  });
  const pending = steps.slice(entries.length);
  if (!matchesSchema && !pending.length) stale();
  return {
    tuple: [
      space.id,
      space.namespace,
      space.dependsOn,
      catalogDigest,
      matchesSchema,
      entries,
      space.extensions.map((e) => [e.name, e.schema, e.version]),
    ],
    pending,
    matches: matchesSchema && !pending.length,
  };
}

interface Review {
  readonly plan: ExecutableMigrationPlan;
  readonly pending: readonly MigrationStep[];
  readonly install: readonly ExtensionInstall[];
}

export async function review(
  target: string,
  spaces: readonly MigrationSpace[],
  allowed: ReadonlyMap<string, ApprovedExtension>,
  reader: MigrationReader,
): Promise<Review> {
  const facts: unknown[] = [];
  const pending: MigrationStep[] = [];
  for (const space of spaces) {
    const state = await observe(reader, space);
    facts.push(state.tuple);
    pending.push(...state.pending);
  }
  const extensions = await preflight(spaces, allowed, reader);
  const baselineDigest = await migrationDigest(
    JSON.stringify(['netscript.baseline.v1', facts, extensions.baseline]),
  );
  const payload = {
    target,
    baselineDigest,
    spaceIds: Object.freeze(spaces.map((s) => s.id)),
    migrations: Object.freeze(
      pending.map(({ namespace, id, digest }) =>
        Object.freeze({ id: namespace + '.' + id, digest })
      ),
    ),
  };
  const plan = Object.freeze({ ...payload, digest: await planDigest(payload) });
  return { plan, pending, install: extensions.install };
}
