import { DbError } from '@netscript/database/contracts';
import type { DbSpaceDescriptor, SpaceOptions } from '../domain/space.ts';
import {
  dependencyOrder,
  distinct,
  identifier,
  physicalName,
  quotedName,
} from '../domain/order.ts';
import { pgExtension } from '../domain/extension.ts';
import { defineView } from '../domain/view.ts';
import type { SchemaInspector } from '../ports/schema-inspector.ts';

const prefixed = new Set(['sqlite', 'turso', 'mysql']);

function entries<T>(values: readonly T[] | undefined): readonly T[] {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new TypeError('Expected a list of space metadata.');
  return values;
}

function describeSpace<S extends object>(
  id: string,
  options: SpaceOptions<S>,
): DbSpaceDescriptor<S> {
  identifier(id);
  const { schema, dialect = 'postgres', adoptPublic = false, rls, migrations, views, triggers } =
    options;
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('Expected a schema object.');
  }
  if (typeof adoptPublic !== 'boolean') throw new TypeError('Invalid public adoption flag.');
  const unmanagedTables = Object.freeze(Array.from(entries(options.unmanagedTables), quotedName));
  if (unmanagedTables.length && !adoptPublic) {
    throw new TypeError('Only an adopted space can have unmanaged tables.');
  }
  const enabled = rls?.enabled;
  if (rls !== undefined && typeof enabled !== 'boolean') throw new TypeError('Invalid RLS flag.');
  if (!prefixed.has(dialect) && dialect !== 'postgres' && dialect !== 'mssql') {
    throw new TypeError('Unsupported space dialect.');
  }
  const extensions = Object.freeze(
    Array.from(entries(options.extensions), (ext) => pgExtension(ext.name, ext)),
  );
  if (
    dialect !== 'postgres' &&
    (adoptPublic || extensions.length || enabled)
  ) throw new DbError('db.capability.unsupported', { space: id });
  if (
    dialect === 'postgres' &&
    ((id === 'public' && !adoptPublic) || id.startsWith('pg_') || id === 'information_schema')
  ) throw new TypeError('Reserved schema name.');
  const namespace = adoptPublic ? 'public' : prefixed.has(dialect) ? id + '__' : id;
  const dependsOn = distinct(entries(options.dependsOn));
  if (dependsOn.includes(id)) throw new TypeError('A space cannot depend on itself.');
  distinct(extensions.map((ext) => ext.name));
  return Object.freeze({
    id,
    dialect,
    namespace,
    dependsOn,
    adoptPublic,
    unmanagedTables,
    schema: Object.freeze({ ...schema }),
    rls: enabled === undefined ? undefined : Object.freeze({ enabled }),
    extensions,
    views: Object.freeze(Array.from(entries(views), (view) => defineView(view.binding, view))),
    triggers: Object.freeze(Array.from(entries(triggers))),
    migrations: Object.freeze(
      Array.from(entries(migrations), ({ id, sql, digest }) => Object.freeze({ id, sql, digest })),
    ),
  });
}

function checkPhysical(space: DbSpaceDescriptor, inspect: SchemaInspector) {
  const names = new Set<string>();
  // Adopted tables keep the names that the application gave them.
  const checkName = space.adoptPublic ? quotedName : physicalName;
  const register = (name: string) => {
    checkName(name);
    if (
      prefixed.has(space.dialect) &&
      (name === space.namespace + 'ns_migrations' || !name.startsWith(space.namespace))
    ) throw new TypeError('Incorrectly scoped database object.');
    if (names.has(name)) throw new TypeError('Duplicate physical object.');
    names.add(name);
  };
  const relations = inspect(space);
  for (const relation of relations) {
    if (
      prefixed.has(space.dialect)
        ? relation.schema !== undefined
        : (relation.schema ?? 'public') !== space.namespace
    ) throw new TypeError('Relation outside owned schema.');
    register(relation.name);
    relation.indexes.forEach(register);
  }
  space.triggers?.forEach(register);
  for (const view of space.views) {
    for (const src of view.sources) if (src.space === space.id) checkName(src.table);
  }
  if (space.unmanagedTables?.some((name) => names.has(name))) {
    throw new TypeError('An unmanaged table is part of the schema.');
  }
  return relations;
}

export function validateSpace<S extends object>(
  id: string,
  options: SpaceOptions<S>,
  inspect: SchemaInspector,
): DbSpaceDescriptor<S> {
  const space = describeSpace(id, options);
  checkPhysical(space, inspect);
  return space;
}

export function compose<S extends object>(
  spaces: readonly DbSpaceDescriptor<S>[],
  inspect: SchemaInspector,
): readonly DbSpaceDescriptor<S>[] {
  if (!Array.isArray(spaces)) throw new TypeError('Expected a list of spaces.');
  // Keep the values checked here even when the input is a generated descriptor with accessors.
  const snapshots = Array.from(spaces, (space: DbSpaceDescriptor<S>) => {
    const snapshot = describeSpace(space.id, space);
    if (snapshot.namespace !== space.namespace) {
      throw new TypeError('Unexpected space namespace.');
    }
    return snapshot;
  });
  const sorted = dependencyOrder(snapshots, (s) => s.id, (s) => s.dependsOn);
  const namespaces = new Set<string>();
  const owners = new Map<string, string>();
  const relations = new Map(sorted.map((space) => [space, checkPhysical(space, inspect)]));
  const key = (schema: string | undefined, name: string) => (schema ?? 'public') + '.' + name;
  for (const [space, objects] of relations) {
    if (space.dialect !== sorted[0].dialect || namespaces.has(space.namespace)) {
      throw new TypeError('Target ownership conflict.');
    }
    namespaces.add(space.namespace);
    for (const object of objects) owners.set(key(object.schema, object.name), space.id);
  }
  for (const [space, objects] of relations) {
    const allowed = (owner: string | undefined) =>
      owner !== undefined && (owner === space.id || space.dependsOn.includes(owner));
    for (const obj of objects) {
      for (const ref of obj.references) {
        if (!allowed(owners.get(key(ref.schema, ref.name)))) {
          throw new TypeError('Undeclared foreign key dependency.');
        }
      }
    }
    for (const view of space.views) {
      for (const src of view.sources) {
        const owner = sorted.find((s) => s.id === src.space);
        if (
          !allowed(src.space) || !owner || !relations.get(owner)?.some((o) => o.name === src.table)
        ) throw new TypeError('Undeclared view source.');
      }
    }
  }
  return sorted;
}
