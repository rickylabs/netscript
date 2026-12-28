import { isSQLWrapper, sql } from 'drizzle-orm';
import { customType } from 'drizzle-orm/pg-core';

/** Case-insensitive PostgreSQL `citext` column builder. */
export const citext: {
  (dbName?: string): ReturnType<
    ReturnType<(typeof import('drizzle-orm/pg-core'))['customType']>
  >;
} = customType<{ data: string; driverData: string }>({
  dataType(): string {
    return 'citext';
  },
}) as {
  (dbName?: string): ReturnType<
    ReturnType<(typeof import('drizzle-orm/pg-core'))['customType']>
  >;
};

/** 2D coordinate point matching PostGIS `geometry({ mode: 'xy', type: 'point' })`. */
export interface GeoPoint {
  /** Longitude or X coordinate. */
  readonly x: number;
  /** Latitude or Y coordinate. */
  readonly y: number;
}

/** 2D bounding envelope for PostGIS `ST_MakeEnvelope`. */
export interface GeoEnvelope {
  /** Minimum X / western longitude bound. */
  readonly minX: number;
  /** Minimum Y / southern latitude bound. */
  readonly minY: number;
  /** Maximum X / eastern longitude bound. */
  readonly maxX: number;
  /** Maximum Y / northern latitude bound. */
  readonly maxY: number;
  /** Spatial reference ID. Defaults to `4326`. */
  readonly srid?: number;
}

function vectorParam(
  value:
    | readonly number[]
    | readonly string[]
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> }
    | string,
): { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> } | string {
  if (isSQLWrapper(value) || typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * Custom typed pgvector cosine similarity operator (`1 - (col <=> val)`).
 * Accepts numeric arrays, string arrays, raw vector literals, or `SQLWrapper` / subquery builders.
 *
 * @param column Vector column or SQL expression.
 * @param value Target vector array, literal string, or Drizzle subquery (`SQLWrapper`).
 * @returns Parameterized SQL expression computing cosine similarity in `[-1, 1]`.
 * @example
 * ```ts
 * import { cosineSimilarity } from '@netscript/database-drizzle-postgres/extensions';
 * import { pgTable, vector } from 'drizzle-orm/pg-core';
 * const docs = pgTable('docs', { embedding: vector({ dimensions: 3 }) });
 * const score = cosineSimilarity(docs.embedding, [1, 0, 0]);
 * ```
 */
export function cosineSimilarity(
  column:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
  value:
    | readonly number[]
    | readonly string[]
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> }
    | string,
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  const param = vectorParam(value);
  return sql<number>`1 - (${column} <=> ${param})`;
}

/**
 * Custom typed pgvector bounded L2 similarity operator (`1 / (1 + (col <-> val))`).
 *
 * @param column Vector column or SQL expression.
 * @param value Target vector array, literal string, or Drizzle subquery (`SQLWrapper`).
 * @returns Parameterized SQL expression computing bounded L2 similarity in `(0, 1]`.
 * @example
 * ```ts
 * import { l2Similarity } from '@netscript/database-drizzle-postgres/extensions';
 * import { pgTable, vector } from 'drizzle-orm/pg-core';
 * const docs = pgTable('docs', { embedding: vector({ dimensions: 3 }) });
 * const score = l2Similarity(docs.embedding, [1, 0, 0]);
 * ```
 */
export function l2Similarity(
  column:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
  value:
    | readonly number[]
    | readonly string[]
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> }
    | string,
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  const param = vectorParam(value);
  return sql<number>`1.0 / (1.0 + (${column} <-> ${param}))`;
}

/** Return the spatial reference identifier (`ST_SRID`) of a PostGIS geometry expression. */
export function stSrid(
  column:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  return sql<number>`ST_SRID(${column})`;
}

/** Return the X coordinate (`ST_X`) of a PostGIS point expression. */
export function stX(
  column:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  return sql<number>`ST_X(${column})`;
}

/** Return the Y coordinate (`ST_Y`) of a PostGIS point expression. */
export function stY(
  column:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  return sql<number>`ST_Y(${column})`;
}

/** Return `ST_Intersects(a, b)` for two PostGIS geometry expressions. */
export function stIntersects(
  a:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
  b:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  return sql<boolean>`ST_Intersects(${a}, ${b})`;
}

/** Return `ST_DWithin(a, b, distance)` for two PostGIS geometry expressions. */
export function stDWithin(
  a:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
  b:
    | InstanceType<(typeof import('drizzle-orm'))['Column']>
    | { getSQL(): InstanceType<(typeof import('drizzle-orm'))['SQL']> },
  distance: number,
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  if (!Number.isFinite(distance) || distance < 0) {
    throw new TypeError('ST_DWithin distance must be a non-negative finite number.');
  }
  return sql<boolean>`ST_DWithin(${a}, ${b}, ${distance})`;
}

/** Build a parameterized PostGIS envelope (`ST_MakeEnvelope`) with default SRID 4326. */
export function stMakeEnvelope(
  envelope: GeoEnvelope,
): InstanceType<(typeof import('drizzle-orm'))['SQL']> {
  const { minX, minY, maxX, maxY, srid = 4326 } = envelope;
  for (const coord of [minX, minY, maxX, maxY]) {
    if (!Number.isFinite(coord)) {
      throw new TypeError('Envelope coordinates must be finite numbers.');
    }
  }
  if (!Number.isSafeInteger(srid) || srid < 0) {
    throw new TypeError('Envelope SRID must be a non-negative safe integer.');
  }
  return sql`ST_MakeEnvelope(${minX}, ${minY}, ${maxX}, ${maxY}, ${srid})`;
}
