/**
 * @module kernel/adapters/database/drizzle/kit-snapshot
 *
 * Reads the tables of a space from the snapshot that Drizzle Kit writes next to each migration. The
 * snapshot has the whole schema after the migration, so no SQL has to be parsed.
 */

import { type ExpectedSpaceCatalog, normalizePgTypeName } from './catalog-matcher.ts';

interface KitEntity {
  readonly entityType?: string;
  readonly name?: string;
  readonly table?: string;
  readonly type?: string;
  readonly notNull?: boolean;
  readonly dimensions?: number;
  readonly columns?: readonly string[];
}

/**
 * Read the expected tables and columns from a PostgreSQL snapshot of Drizzle Kit.
 *
 * @param snapshot Text of `migrations/<id>/snapshot.json`.
 * @returns The tables, or `undefined` when the text has another format.
 */
export function readKitSnapshotCatalog(snapshot: string): ExpectedSpaceCatalog | undefined {
  const { ddl } = JSON.parse(snapshot) as { readonly ddl?: readonly KitEntity[] };
  if (!Array.isArray(ddl)) return undefined;
  const entities: readonly KitEntity[] = ddl;
  const keyColumns = new Set(
    entities.flatMap(({ entityType, table, columns }) =>
      entityType === 'pks' ? (columns ?? []).map((column) => JSON.stringify([table, column])) : []
    ),
  );
  const tables = new Map<string, Map<string, { typeNorm: string; notNull: boolean }>>();
  for (const { entityType, name } of entities) {
    if (entityType === 'tables' && name !== undefined) tables.set(name, new Map());
  }
  for (const { entityType, table, name, type, notNull, dimensions } of entities) {
    if (entityType !== 'columns' || table === undefined || name === undefined) continue;
    tables.get(table)?.set(name, {
      typeNorm: normalizePgTypeName(`${type ?? 'text'}${dimensions ? '[]' : ''}`),
      notNull: notNull === true || keyColumns.has(JSON.stringify([table, name])),
    });
  }
  return tables;
}
