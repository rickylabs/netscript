import { identifier } from './order.ts';

/** Capabilities and installation requirements of a PostgreSQL extension. */
export interface PgExtensionOptions<
  C extends object = object,
  H extends object = object,
  D = unknown,
> {
  /** Optional required extension version. */
  readonly version?: string;
  /** Optional installation namespace. */
  readonly schema?: string;
  /** Typed Drizzle column builders. */
  readonly columns: C;
  /** Query operators and application helpers. */
  readonly helpers: H;
  /** Runtime validation schema for projected values. */
  readonly dto: D;
  /** Extension objects excluded during introspection. */
  readonly kitFilter: readonly string[];
}

/** Immutable extension declaration with no installation authority. */
export interface PgExtension<C extends object = object, H extends object = object, D = unknown>
  extends PgExtensionOptions<C, H, D> {
  /** PostgreSQL extension identifier. */
  readonly name: string;
  /** Provisioning belongs to the migration owner. */
  readonly generatesCreateExtension: false;
}

/** Group typed extension columns, operators and DTO validation with the required database version. */
export function pgExtension<C extends object, H extends object, D>(
  name: string,
  options: PgExtensionOptions<C, H, D>,
): PgExtension<C, H, D> {
  if (options.schema !== undefined) identifier(options.schema);
  if (options.version !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(options.version)) {
    throw new TypeError('Invalid extension version.');
  }
  return Object.freeze({
    ...options,
    name: identifier(name),
    generatesCreateExtension: false as const,
    columns: Object.freeze({ ...options.columns }),
    helpers: Object.freeze({ ...options.helpers }),
    kitFilter: Object.freeze(options.kitFilter.map(identifier)),
  });
}
