import { identifier, physicalName } from './order.ts';

const scopes = new Set(['tenant', 'public', 'cross-tenant']);

/** A source relation whose changes invalidate a view. */
export interface ViewSource {
  /** Owning space. */
  readonly space: string;
  /** Physical table or view name. */
  readonly table: string;
}

/** Access and refresh policy for a typed view. */
export interface ViewOptions<D = unknown> {
  /** Validated projection schema. */
  readonly dto: D;
  /** Relations used to populate the view. */
  readonly sources: readonly ViewSource[];
  /** Existing views are managed externally. */
  readonly existing?: boolean;
  /** A regular PostgreSQL view must enforce the invoking user's policy. */
  readonly securityInvoker?: boolean;
  /** Scope of rows in this projection. */
  readonly scope: 'tenant' | 'public' | 'cross-tenant';
  /** Whether the tenant runtime may select this relation. */
  readonly tenantRead?: boolean;
  /** Unique index supporting concurrent PostgreSQL refresh. */
  readonly materialized?: { readonly uniqueIndex: string };
}

/** A Drizzle view binding paired with its runtime projection and sources. */
export interface ViewDescriptor<V extends object = object, D = unknown> extends ViewOptions<D> {
  /** Native view object. */
  readonly binding: V;
}

/** Declare a view and its invalidation inputs without granting database privileges. */
export function defineView<V extends object, D>(
  binding: V,
  options: ViewOptions<D>,
): ViewDescriptor<V, D> {
  const { dto, scope, existing, securityInvoker, tenantRead, sources, materialized } = options;
  if (!scopes.has(scope)) throw new TypeError('Unknown view scope.');
  for (const flag of [existing, securityInvoker, tenantRead]) {
    if (flag !== undefined && typeof flag !== 'boolean') throw new TypeError('Invalid view flag.');
  }
  if (tenantRead && scope === 'cross-tenant') {
    throw new TypeError('Cross-tenant views cannot grant tenant access.');
  }
  if (!Array.isArray(sources)) throw new TypeError('A view requires source relations.');
  const relations = Array.from(
    sources,
    ({ space, table }: ViewSource) =>
      Object.freeze({ space: identifier(space), table: physicalName(table) }),
  );
  if (!relations.length) throw new TypeError('A view requires source relations.');
  return Object.freeze({
    binding,
    dto,
    scope,
    existing,
    securityInvoker,
    tenantRead,
    materialized: materialized === undefined ? undefined : Object.freeze({
      uniqueIndex: identifier(materialized.uniqueIndex),
    }),
    sources: Object.freeze(relations),
  });
}
