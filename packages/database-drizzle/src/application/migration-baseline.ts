import { DbError } from '@netscript/database/contracts';
import type { ExecutableMigrationPlan } from '@netscript/database/ports/operations';
import { migrationDigest, normalizeSql, validDigest } from '../domain/digest.ts';
import { localId, planDigest } from '../domain/migration-plan.ts';
import { acceptedMode } from './migration-step-error.ts';
import { dependencyOrder, distinct, identifier } from '../domain/order.ts';
import { adapterCommand, splitSqlForDialect } from '../domain/split.ts';
import type { SpaceDialect } from '../domain/space.ts';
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

const SUPPORTED_DIALECTS = new Set<SpaceDialect>([
  'postgres',
  'mysql',
  'mssql',
  'sqlite',
  'turso',
]);
const PREFIXED_DIALECTS = new Set<SpaceDialect>(['mysql', 'sqlite', 'turso']);

function isSupportedDialect(dialect: string): dialect is SpaceDialect {
  return SUPPORTED_DIALECTS.has(dialect as SpaceDialect);
}

function register(item: MigrationSpace): MigrationSpace {
  const { id, namespace, dialect, adoptPublic = false, dependsOn, extensions, migrations } = item;
  identifier(id);
  if (!isSupportedDialect(dialect)) throw new DbError('db.capability.unsupported');
  if (
    typeof adoptPublic !== 'boolean' || !Array.isArray(dependsOn) ||
    !Array.isArray(extensions) || !Array.isArray(migrations)
  ) stale();
  if (dialect !== 'postgres' && (adoptPublic || extensions.length > 0)) {
    throw new DbError('db.capability.unsupported', { space: id });
  }
  const expectedNamespace = dialect === 'postgres'
    ? (adoptPublic ? 'public' : id)
    : PREFIXED_DIALECTS.has(dialect)
    ? `${id}__`
    : id;
  if (
    (dialect === 'postgres' &&
      (id.startsWith('pg_') || id === 'information_schema' || (id === 'public' && !adoptPublic))) ||
    (dialect === 'mssql' && (id === 'dbo' || id === 'sys' || id === 'information_schema')) ||
    namespace !== expectedNamespace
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
  const dialect = spaces[0].dialect;
  const namespaces = new Set<string>();
  for (const space of spaces) {
    if (space.dialect !== dialect) throw new DbError('db.capability.unsupported');
    if (namespaces.has(space.namespace)) stale();
    namespaces.add(space.namespace);
  }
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

async function bundle(
  space: MigrationSpace,
  dialect: SpaceDialect,
): Promise<readonly MigrationStep[]> {
  const steps: MigrationStep[] = [];
  for (const { id, sql, digest } of space.migrations) {
    if (await migrationDigest(sql) !== digest) mismatch();
    const statements = splitSqlForDialect(dialect, sql);
    if (!statements.length) mismatch();
    if (statements.some(adapterCommand)) throw new DbError('db.policy.denied');
    steps.push(Object.freeze({ namespace: space.namespace, id, digest, statements }));
  }
  return steps;
}

/** Settle how a pending step runs. A recorded step already ran and is left alone. */
function withMode(step: MigrationStep, dialect: SpaceDialect, sql: string): MigrationStep {
  const mode = acceptedMode(dialect, step.namespace + '.' + step.id, sql);
  return mode.kind === 'concurrent' ? Object.freeze({ ...step, concurrent: mode.statement }) : step;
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
  const { dialect } = space;
  if (!isSupportedDialect(dialect)) throw new DbError('db.capability.unsupported');
  const steps = await bundle(space, dialect);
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
  const pending = steps.slice(entries.length).map((step, i) =>
    withMode(step, dialect, space.migrations[entries.length + i].sql)
  );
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
  const withoutTransaction = pending.filter((step) => step.concurrent)
    .map(({ namespace, id }) => namespace + '.' + id);
  const payload = {
    target,
    baselineDigest,
    spaceIds: Object.freeze(spaces.map((s) => s.id)),
    migrations: Object.freeze(
      pending.map(({ namespace, id, digest }) =>
        Object.freeze({ id: namespace + '.' + id, digest })
      ),
    ),
    ...(withoutTransaction.length ? { withoutTransaction: Object.freeze(withoutTransaction) } : {}),
  };
  const plan = Object.freeze({ ...payload, digest: await planDigest(payload) });
  return { plan, pending, install: extensions.install };
}
