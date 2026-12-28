import { pgExtension } from '@netscript/database-drizzle';
import {
  cosineDistance,
  hammingDistance,
  innerProduct,
  jaccardDistance,
  l1Distance,
  l2Distance,
  sql,
} from 'drizzle-orm';
import { bit, geometry, halfvec, sparsevec, vector } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  citext,
  cosineSimilarity,
  l2Similarity,
  stDWithin,
  stIntersects,
  stMakeEnvelope,
  stSrid,
  stX,
  stY,
} from './operators.ts';

/** Optional version and target installation schema for a PostgreSQL extension descriptor. */
export interface PgExtensionConfig {
  /** Exact required extension version, when pinned by the application. */
  readonly version?: string;
  /** Schema where the extension should reside (e.g., `'extensions'` or `'public'`). */
  readonly schema?: string;
}

const vectorDto = Object.freeze({
  vector: z.array(z.number().finite()),
  sparsevec: z.string().regex(/^\{.*\}\/\d+$/),
  bit: z.string().regex(/^[01]+$/),
});

const postgisDto = Object.freeze({
  point: z.object({ x: z.number().finite(), y: z.number().finite() }),
});

const citextDto = Object.freeze({
  text: z.string(),
});

const pgVectorColumns = Object.freeze({ vector, halfvec, sparsevec, bit });
const pgVectorHelpers = Object.freeze({
  l2Distance,
  l1Distance,
  innerProduct,
  cosineDistance,
  hammingDistance,
  jaccardDistance,
  cosineSimilarity,
  l2Similarity,
});

const postgisColumns = Object.freeze({ geometry });
const postgisHelpers = Object.freeze({
  stSrid,
  stX,
  stY,
  stIntersects,
  stDWithin,
  stMakeEnvelope,
});

function eqIgnoreCase(
  column: { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
  value: string,
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  return sql<boolean>`${column} = ${value}::citext`;
}

const citextColumns = Object.freeze({ citext });
const citextHelpers = Object.freeze({ eqIgnoreCase });

/**
 * Create the canonical `pgvector` (`vector`) extension descriptor bundling `vector`,
 * `halfvec`, `sparsevec`, `bit`, Drizzle's six distance operators, and NetScript's
 * custom `cosineSimilarity` and `l2Similarity` helpers.
 *
 * @param config Optional pinned version and installation schema.
 * @returns An immutable `PgExtension` descriptor (`generatesCreateExtension: false`).
 * @example
 * ```ts
 * import { pgVectorExtension } from '@netscript/database-drizzle-postgres/extensions';
 * const ext = pgVectorExtension({ schema: 'public' });
 * ```
 */
export function pgVectorExtension(
  config: PgExtensionConfig = {},
):
  & Omit<
    ReturnType<(typeof import('@netscript/database-drizzle'))['pgExtension']>,
    'columns' | 'helpers' | 'dto'
  >
  & {
    readonly columns: Readonly<{
      vector: (typeof import('drizzle-orm/pg-core'))['vector'];
      halfvec: (typeof import('drizzle-orm/pg-core'))['halfvec'];
      sparsevec: (typeof import('drizzle-orm/pg-core'))['sparsevec'];
      bit: (typeof import('drizzle-orm/pg-core'))['bit'];
    }>;
    readonly helpers: Readonly<{
      l2Distance: (typeof import('drizzle-orm'))['l2Distance'];
      l1Distance: (typeof import('drizzle-orm'))['l1Distance'];
      innerProduct: (typeof import('drizzle-orm'))['innerProduct'];
      cosineDistance: (typeof import('drizzle-orm'))['cosineDistance'];
      hammingDistance: (typeof import('drizzle-orm'))['hammingDistance'];
      jaccardDistance: (typeof import('drizzle-orm'))['jaccardDistance'];
      cosineSimilarity: typeof cosineSimilarity;
      l2Similarity: typeof l2Similarity;
    }>;
    readonly dto: Readonly<{
      vector: InstanceType<(typeof import('zod'))['ZodType']>;
      sparsevec: InstanceType<(typeof import('zod'))['ZodType']>;
      bit: InstanceType<(typeof import('zod'))['ZodType']>;
    }>;
  } {
  return pgExtension('vector', {
    version: config.version,
    schema: config.schema,
    columns: pgVectorColumns,
    helpers: pgVectorHelpers,
    dto: vectorDto,
    kitFilter: [],
  });
}

/**
 * Create the canonical `postgis` extension descriptor bundling Drizzle's `geometry`
 * builder, typed spatial operators, and Kit exclusion filters for PostGIS system objects.
 *
 * @param config Optional pinned version and installation schema.
 * @returns An immutable `PgExtension` descriptor (`generatesCreateExtension: false`).
 * @example
 * ```ts
 * import { postgisExtension } from '@netscript/database-drizzle-postgres/extensions';
 * const ext = postgisExtension({ schema: 'public' });
 * ```
 */
export function postgisExtension(
  config: PgExtensionConfig = {},
):
  & Omit<
    ReturnType<(typeof import('@netscript/database-drizzle'))['pgExtension']>,
    'columns' | 'helpers' | 'dto'
  >
  & {
    readonly columns: Readonly<{ geometry: (typeof import('drizzle-orm/pg-core'))['geometry'] }>;
    readonly helpers: Readonly<{
      stSrid: typeof stSrid;
      stX: typeof stX;
      stY: typeof stY;
      stIntersects: typeof stIntersects;
      stDWithin: typeof stDWithin;
      stMakeEnvelope: typeof stMakeEnvelope;
    }>;
    readonly dto: Readonly<{ point: InstanceType<(typeof import('zod'))['ZodType']> }>;
  } {
  return pgExtension('postgis', {
    version: config.version,
    schema: config.schema,
    columns: postgisColumns,
    helpers: postgisHelpers,
    dto: postgisDto,
    kitFilter: ['spatial_ref_sys', 'geography_columns', 'geometry_columns'],
  });
}

/**
 * Create the canonical `citext` extension descriptor bundling the `citext` custom column
 * builder and case-insensitive equality helper.
 *
 * @param config Optional pinned version and installation schema.
 * @returns An immutable `PgExtension` descriptor (`generatesCreateExtension: false`).
 * @example
 * ```ts
 * import { citextExtension } from '@netscript/database-drizzle-postgres/extensions';
 * const ext = citextExtension({ schema: 'public' });
 * ```
 */
export function citextExtension(
  config: PgExtensionConfig = {},
):
  & Omit<
    ReturnType<(typeof import('@netscript/database-drizzle'))['pgExtension']>,
    'columns' | 'helpers' | 'dto'
  >
  & {
    readonly columns: Readonly<{ citext: typeof citext }>;
    readonly helpers: Readonly<{
      eqIgnoreCase: (
        column: { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
        value: string,
      ) => InstanceType<(typeof import('drizzle-orm'))['SQL']>;
    }>;
    readonly dto: Readonly<{ text: InstanceType<(typeof import('zod'))['ZodType']> }>;
  } {
  return pgExtension('citext', {
    version: config.version,
    schema: config.schema,
    columns: citextColumns,
    helpers: citextHelpers,
    dto: citextDto,
    kitFilter: [],
  });
}
