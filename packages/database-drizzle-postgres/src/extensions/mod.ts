/**
 * Built-in PostgreSQL extension descriptors (`pgvector`, PostGIS, `citext`) and
 * custom typed Drizzle `SQLWrapper` helpers.
 *
 * @example
 * ```ts
 * import { pgVectorExtension, cosineSimilarity } from '@netscript/database-drizzle-postgres/extensions';
 * const vectorExt = pgVectorExtension();
 * ```
 * @module
 */
export {
  citextExtension,
  type PgExtensionConfig,
  pgVectorExtension,
  postgisExtension,
} from './descriptors.ts';
export {
  citext,
  cosineSimilarity,
  type GeoEnvelope,
  type GeoPoint,
  l2Similarity,
  stDWithin,
  stIntersects,
  stMakeEnvelope,
  stSrid,
  stX,
  stY,
} from './operators.ts';
