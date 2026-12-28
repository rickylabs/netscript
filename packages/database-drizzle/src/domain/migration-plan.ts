import { migrationDigest, validDigest } from './digest.ts';
import { distinct, identifier } from './order.ts';

interface Plan {
  readonly target: string;
  readonly spaceIds: readonly string[];
  readonly baselineDigest: string;
  readonly migrations: readonly { readonly id: string; readonly digest: string }[];
  readonly withoutTransaction?: readonly string[];
  readonly digest: string;
}

function exact(item: object, names: readonly string[]) {
  if (
    item === null || typeof item !== 'object' || Array.isArray(item) ||
    Reflect.ownKeys(item).length !== names.length ||
    !names.every((key) => Object.hasOwn(item, key))
  ) {
    throw new TypeError('Invalid migration plan shape.');
  }
}

export function localId(id: string): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) {
    throw new TypeError('Invalid migration ID.');
  }
  return id;
}

function planNamespace(name: string): string {
  if (typeof name === 'string' && /^[a-z][a-z0-9_]{0,60}__$/.test(name)) {
    const base = name.slice(0, -2);
    if (!base.includes('__')) return name;
  }
  return identifier(name);
}

export function snapshotPlan(input: Plan): Plan {
  const { target, spaceIds, baselineDigest, migrations, withoutTransaction, digest } = input;
  exact(input, [
    'target',
    'spaceIds',
    'baselineDigest',
    'migrations',
    ...(withoutTransaction ? ['withoutTransaction'] : []),
    'digest',
  ]);
  if (
    !Array.isArray(spaceIds) || !spaceIds.length || !Array.isArray(migrations) ||
    !validDigest(baselineDigest) || !validDigest(digest)
  ) throw new TypeError('Invalid migration plan.');
  return Object.freeze({
    target: identifier(target),
    spaceIds: distinct(spaceIds),
    baselineDigest,
    digest,
    migrations: Object.freeze(Array.from(migrations, (step) => {
      exact(step, ['id', 'digest']);
      const { id, digest } = step;
      if (typeof id !== 'string' || !validDigest(digest)) {
        throw new TypeError('Invalid migration reference.');
      }
      const parts = id.split('.');
      if (parts.length !== 2) throw new TypeError('Expected a qualified migration ID.');
      planNamespace(parts[0]);
      localId(parts[1]);
      return Object.freeze({ id, digest });
    })),
    ...(withoutTransaction ? { withoutTransaction: Object.freeze([...withoutTransaction]) } : {}),
  });
}

export function planContent(plan: Omit<Plan, 'digest'>): string {
  return JSON.stringify([
    'netscript.migration.v1',
    plan.target,
    plan.baselineDigest,
    plan.spaceIds,
    plan.migrations.map(({ id, digest }) => [id, digest]),
    ...(plan.withoutTransaction ? [plan.withoutTransaction] : []),
  ]);
}

export function planDigest(plan: Omit<Plan, 'digest'>): Promise<string> {
  return migrationDigest(planContent(plan));
}
