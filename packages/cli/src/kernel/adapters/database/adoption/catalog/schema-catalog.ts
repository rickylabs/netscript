/**
 * @module kernel/adapters/database/adoption/catalog/schema-catalog
 *
 * Reads the tables of one PostgreSQL schema with the text that PostgreSQL itself writes for each
 * definition. Two schemas can be compared by that text when each is first in the search path.
 */

import { quoteIdentifier, sqlLiteral } from '../drizzle/schema-code.ts';

/** Runs one statement on the connection of a transaction. */
export type CatalogQuery = (statement: string) => Promise<readonly Record<string, unknown>[]>;

/** Column of a table. */
export interface CatalogColumn {
  readonly type: string;
  readonly notNull: boolean;
  /** Default expression, or `OWN_SEQUENCE` for the sequence of a serial column. */
  readonly default?: string;
  /** Clause of a generated column, such as `GENERATED ALWAYS AS (a + b) STORED`. */
  readonly generated?: string;
}

/** Stands for the default of a serial column, whose sequence can have any name. */
export const OWN_SEQUENCE = 'nextval(own sequence)';

/** Constraint of a table, without the `NOT NULL` ones. */
export interface CatalogConstraint {
  /** `p` primary key, `u` unique, `f` foreign key, `c` check, `x` exclusion. */
  readonly kind: 'p' | 'u' | 'f' | 'c' | 'x';
  readonly definition: string;
  /** Table that a foreign key points to, with its schema when that is another one. */
  readonly references?: string;
}

/** One table with its definitions by name. */
export interface CatalogTable {
  readonly columns: ReadonlyMap<string, CatalogColumn>;
  /** Indexes that no constraint owns. */
  readonly indexes: ReadonlyMap<string, string>;
  readonly constraints: ReadonlyMap<string, CatalogConstraint>;
  /** Triggers and row security policies, such as `trigger "touch"`. */
  readonly attachments: readonly string[];
}

/** Tables and enums of one PostgreSQL schema. */
export interface SchemaCatalog {
  readonly tables: ReadonlyMap<string, CatalogTable>;
  readonly enums: ReadonlyMap<string, readonly string[]>;
  /** Views and functions that no extension owns, such as `view "totals"`. */
  readonly objects: readonly string[];
}

function readColumn(row: Record<string, unknown>): CatalogColumn {
  const column = { type: String(row.type), notNull: row.not_null === true };
  if (row.expression === null) return column;
  const expression = String(row.expression);
  if (row.generated === 's' || row.generated === 'v') {
    const kind = row.generated === 's' ? 'STORED' : 'VIRTUAL';
    return { ...column, generated: `GENERATED ALWAYS AS (${expression}) ${kind}` };
  }
  return {
    ...column,
    default: row.own_sequence === true && expression.startsWith('nextval(')
      ? OWN_SEQUENCE
      : expression,
  };
}

/** Read a schema. The schema must be first in the search path of the transaction. */
export async function readSchemaCatalog(
  query: CatalogQuery,
  schema: string,
): Promise<SchemaCatalog> {
  const namespace = `${sqlLiteral(quoteIdentifier(schema))}::regnamespace`;
  const tables = new Map<string, {
    columns: Map<string, CatalogColumn>;
    indexes: Map<string, string>;
    constraints: Map<string, CatalogConstraint>;
    attachments: string[];
  }>();
  const text = (value: unknown): string => String(value);

  for (
    const row of await query(`
    SELECT c.relname AS "table" FROM pg_catalog.pg_class c
     WHERE c.relnamespace = ${namespace} AND c.relkind IN ('r', 'p') ORDER BY 1`)
  ) {
    tables.set(text(row.table), {
      columns: new Map(),
      indexes: new Map(),
      constraints: new Map(),
      attachments: [],
    });
  }
  for (
    const row of await query(`
    SELECT c.relname AS "table", a.attname AS name, a.attnotnull AS not_null,
           pg_catalog.format_type(a.atttypid, a.atttypmod) AS type,
           pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS expression,
           a.attgenerated::text AS generated,
           EXISTS (SELECT 1 FROM pg_catalog.pg_depend o
                     JOIN pg_catalog.pg_class s ON s.oid = o.objid AND s.relkind = 'S'
                    WHERE o.classid = 'pg_catalog.pg_class'::regclass
                      AND o.refobjid = a.attrelid AND o.refobjsubid = a.attnum
                      AND o.deptype = 'a') AS own_sequence
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE c.relnamespace = ${namespace} AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY c.relname, a.attnum`)
  ) {
    tables.get(text(row.table))?.columns.set(text(row.name), readColumn(row));
  }
  for (
    const row of await query(`
    SELECT c.relname AS "table", i.relname AS name,
           pg_catalog.pg_get_indexdef(i.oid, 0, true) AS definition
      FROM pg_catalog.pg_index x
      JOIN pg_catalog.pg_class c ON c.oid = x.indrelid
      JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
     WHERE c.relnamespace = ${namespace}
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint o
                        WHERE o.conindid = i.oid AND o.contype IN ('p', 'u', 'x'))
     ORDER BY 1, 2`)
  ) {
    tables.get(text(row.table))?.indexes.set(text(row.name), text(row.definition));
  }
  for (
    const row of await query(`
    SELECT c.relname AS "table", o.conname AS name, o.contype::text AS kind,
           pg_catalog.pg_get_constraintdef(o.oid, true) AS definition,
           CASE WHEN r.relnamespace = c.relnamespace THEN r.relname
                WHEN r.oid IS NOT NULL THEN r.relnamespace::regnamespace || '.' || r.relname
           END AS "references"
      FROM pg_catalog.pg_constraint o
      JOIN pg_catalog.pg_class c ON c.oid = o.conrelid
      LEFT JOIN pg_catalog.pg_class r ON r.oid = o.confrelid
     WHERE c.relnamespace = ${namespace} AND o.contype IN ('p', 'u', 'f', 'c', 'x')
     ORDER BY 1, 2`)
  ) {
    tables.get(text(row.table))?.constraints.set(text(row.name), {
      kind: text(row.kind) as CatalogConstraint['kind'],
      definition: text(row.definition),
      ...(row.references === null ? {} : { references: text(row.references) }),
    });
  }
  for (
    const row of await query(`
    SELECT c.relname AS "table", 'trigger "' || t.tgname || '"' AS name
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = ${namespace} AND NOT t.tgisinternal
    UNION ALL
    SELECT c.relname, 'policy "' || p.polname || '"'
      FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
     WHERE c.relnamespace = ${namespace}
     ORDER BY 1, 2`)
  ) {
    tables.get(text(row.table))?.attachments.push(text(row.name));
  }

  const enums = new Map<string, string[]>();
  for (
    const row of await query(`
    SELECT t.typname AS name, e.enumlabel AS label
      FROM pg_catalog.pg_enum e JOIN pg_catalog.pg_type t ON t.oid = e.enumtypid
     WHERE t.typnamespace = ${namespace} ORDER BY 1, e.enumsortorder`)
  ) {
    const labels = enums.get(text(row.name)) ?? [];
    labels.push(text(row.label));
    enums.set(text(row.name), labels);
  }
  const objects = await query(`
    SELECT CASE c.relkind WHEN 'v' THEN 'view "' ELSE 'materialized view "' END
             || c.relname || '"' AS name
      FROM pg_catalog.pg_class c
     WHERE c.relnamespace = ${namespace} AND c.relkind IN ('v', 'm')
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                        WHERE d.objid = c.oid AND d.deptype = 'e')
    UNION
    SELECT 'function "' || p.proname || '"' FROM pg_catalog.pg_proc p
     WHERE p.pronamespace = ${namespace}
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                        WHERE d.objid = p.oid AND d.deptype = 'e')
     ORDER BY 1`);
  return { tables, enums, objects: objects.map(({ name }) => text(name)) };
}
