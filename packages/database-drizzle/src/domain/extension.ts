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
  const { schema, version, columns, helpers, dto, kitFilter } = options;
  if (schema !== undefined) identifier(schema);
  if (
    version !== undefined &&
    (typeof version !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(version))
  ) {
    throw new TypeError('Invalid extension version.');
  }
  if (!Array.isArray(kitFilter)) throw new TypeError('Expected a list of extension filters.');
  for (const record of [columns, helpers]) {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      throw new TypeError('Expected an extension member record.');
    }
  }
  return Object.freeze({
    name: identifier(name),
    schema,
    version,
    dto,
    generatesCreateExtension: false as const,
    columns: Object.freeze({ ...columns }),
    helpers: Object.freeze({ ...helpers }),
    kitFilter: Object.freeze(Array.from(kitFilter, identifier)),
  });
}
