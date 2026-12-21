import type { DbSpaceDescriptor, SpaceOptions } from '../domain/space.ts';
import { dependencyOrder, distinct, identifier } from '../domain/order.ts';
import { pgExtension } from '../domain/extension.ts';
import { defineView } from '../domain/view.ts';
import type { SchemaInspector } from '../ports/schema-inspector.ts';

const prefixed = new Set(['sqlite', 'turso', 'mysql']);

function describeSpace<S extends object>(
  id: string,
  options: SpaceOptions<S>,
): DbSpaceDescriptor<S> {
  identifier(id);
  const dialect = options.dialect ?? 'postgres';
  if (!prefixed.has(dialect) && dialect !== 'postgres' && dialect !== 'mssql') {
    throw new TypeError('Unsupported space dialect.');
  }
  if (
    dialect !== 'postgres' &&
    (options.adoptPublic || options.extensions?.length || options.rls?.enabled)
  ) throw new TypeError('PostgreSQL policy requires PostgreSQL.');
  if (
    dialect === 'postgres' && !options.adoptPublic &&
    (id === 'public' || id.startsWith('pg_') || id === 'information_schema')
  ) throw new TypeError('Reserved schema name.');
  const namespace = options.adoptPublic ? 'public' : prefixed.has(dialect) ? id + '__' : id;
  const dependsOn = distinct(options.dependsOn ?? []);
  if (dependsOn.includes(id)) throw new TypeError('A space cannot depend on itself.');
  const extensions = Object.freeze(
    (options.extensions ?? []).map((ext) => pgExtension(ext.name, ext)),
  );
  distinct(extensions.map((ext) => ext.name));
  return Object.freeze({
    id,
    dialect,
    namespace,
    dependsOn,
    adoptPublic: options.adoptPublic ?? false,
    schema: Object.freeze({ ...options.schema }),
    rls: options.rls && Object.freeze({ ...options.rls }),
    extensions,
    views: Object.freeze((options.views ?? []).map((view) => defineView(view.binding, view))),
    triggers: Object.freeze([...(options.triggers ?? [])]),
    migrations: Object.freeze((options.migrations ?? []).map((m) => Object.freeze({ ...m }))),
  });
}

function checkPhysical(space: DbSpaceDescriptor, inspect: SchemaInspector) {
  const names = new Set<string>();
  const register = (name: string) => {
    if (
      !/^[a-z][a-z0-9_]{0,62}$/.test(name) ||
      (prefixed.has(space.dialect) && name === space.namespace + 'ns_migrations') ||
      (prefixed.has(space.dialect) && !name.startsWith(space.namespace))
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

export function compose<T extends DbSpaceDescriptor>(
  spaces: readonly T[],
  inspect: SchemaInspector,
): readonly T[] {
  for (const space of spaces) {
    if (describeSpace(space.id, space).namespace !== space.namespace) {
      throw new TypeError('Unexpected space namespace.');
    }
  }
  const sorted = dependencyOrder(spaces, (s) => s.id, (s) => s.dependsOn);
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
