/**
 * @module kernel/adapters/database/adoption/catalog/catalog-dependencies
 *
 * Reads what else the statements of `db adopt` touch: objects that use a column or a key, objects
 * outside a schema that its tables need, and event triggers that run for each statement.
 */

import { quoteIdentifier, sqlLiteral } from '../drizzle/schema-code.ts';
import type { CatalogQuery } from './schema-catalog.ts';

/** Event trigger that runs for statements that change definitions. */
export interface EventTrigger {
  readonly name: string;
  /** Event, such as `ddl_command_end`. */
  readonly event: string;
  readonly function: string;
}

/** Part of a schema that needs an object from outside it. */
export interface OutsideReference {
  /** Absent for an object that belongs to no table. */
  readonly table?: string;
  /** Part that needs the object, such as `default value for column total of table orders`. */
  readonly part: string;
  /** Object outside the schema, such as `sequence order_numbers`. */
  readonly object: string;
}

/** Object that stops a change of a table. */
export interface TableDependent {
  readonly table: string;
  /** View, trigger, policy, function, publication or foreign key. */
  readonly object: string;
  /** Present for a foreign key. */
  readonly foreignKey?: { readonly schema: string; readonly table: string; readonly name: string };
}

/** Columns and keys of one table that change. */
export interface TableChange {
  readonly schema: string;
  readonly table: string;
  /** Columns that get another type or that are dropped. */
  readonly columns: readonly string[];
  /** Constraints and indexes that are dropped. */
  readonly definitions: readonly string[];
}

const text = (value: unknown): string => String(value);

/** Read the enabled event triggers of the database that run for a change of a definition. */
export async function readEventTriggers(query: CatalogQuery): Promise<readonly EventTrigger[]> {
  const rows = await query(`
    SELECT e.evtname AS name, e.evtevent AS event, e.evtfoid::regproc::text AS function
      FROM pg_catalog.pg_event_trigger e
     WHERE e.evtenabled IN ('O', 'A') AND e.evtevent <> 'login' ORDER BY 1`);
  return rows.map((row) => ({
    name: text(row.name),
    event: text(row.event),
    function: text(row.function),
  }));
}

/**
 * Find the objects outside a schema that the objects in it need.
 *
 * Objects of PostgreSQL itself and of an extension do not count.
 */
export async function readOutsideReferences(
  query: CatalogQuery,
  schema: string,
): Promise<readonly OutsideReference[]> {
  const namespace = `${sqlLiteral(quoteIdentifier(schema))}::regnamespace`;
  const rows = await query(`
    WITH own (classid, objid, relid) AS (
      SELECT 'pg_catalog.pg_class'::regclass::oid, c.oid,
             CASE WHEN c.relkind IN ('r', 'p') THEN c.oid ELSE x.indrelid END
        FROM pg_catalog.pg_class c LEFT JOIN pg_catalog.pg_index x ON x.indexrelid = c.oid
       WHERE c.relnamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_type'::regclass, oid, NULL
        FROM pg_catalog.pg_type WHERE typnamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_proc'::regclass, oid, NULL
        FROM pg_catalog.pg_proc WHERE pronamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_constraint'::regclass, oid, NULLIF(conrelid, 0)
        FROM pg_catalog.pg_constraint WHERE connamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_attrdef'::regclass, d.oid, d.adrelid
        FROM pg_catalog.pg_attrdef d JOIN pg_catalog.pg_class c ON c.oid = d.adrelid
       WHERE c.relnamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_trigger'::regclass, t.oid, t.tgrelid
        FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
       WHERE c.relnamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_rewrite'::regclass, r.oid, r.ev_class
        FROM pg_catalog.pg_rewrite r JOIN pg_catalog.pg_class c ON c.oid = r.ev_class
       WHERE c.relnamespace = ${namespace}
      UNION ALL SELECT 'pg_catalog.pg_policy'::regclass, p.oid, p.polrelid
        FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
       WHERE c.relnamespace = ${namespace})
    SELECT DISTINCT c.relname AS "table",
           pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid) AS part,
           pg_catalog.pg_describe_object(d.refclassid, d.refobjid, 0) AS object
      FROM pg_catalog.pg_depend d
      JOIN own o ON o.classid = d.classid AND o.objid = d.objid
      LEFT JOIN pg_catalog.pg_class c ON c.oid = o.relid
     -- PostgreSQL gives its own objects lower numbers.
     WHERE d.refobjid >= 16384
       AND d.refclassid NOT IN ('pg_catalog.pg_namespace'::regclass,
                                'pg_catalog.pg_extension'::regclass)
       AND NOT EXISTS (SELECT 1 FROM own x
                        WHERE x.classid = d.refclassid AND x.objid = d.refobjid)
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_depend e
          WHERE e.deptype = 'e' AND e.classid = d.refclassid
            AND (e.objid = d.refobjid
              -- The array of a type does not belong to the extension itself.
              OR e.objid = (SELECT t.typelem FROM pg_catalog.pg_type t
                             WHERE d.refclassid = 'pg_catalog.pg_type'::regclass
                               AND t.oid = d.refobjid)))
     ORDER BY 1, 2, 3`);
  return rows.map((row) => ({
    ...(row.table === null ? {} : { table: text(row.table) }),
    part: text(row.part),
    object: text(row.object),
  }));
}

/** Find the objects for which PostgreSQL refuses to change a column or a key of a table. */
export async function readTableDependents(
  query: CatalogQuery,
  { schema, table, columns, definitions }: TableChange,
): Promise<readonly TableDependent[]> {
  const list = (names: readonly string[]): string =>
    `ARRAY[${names.map(sqlLiteral).join(', ')}]::text[]`;
  const relation = `${
    sqlLiteral(`${quoteIdentifier(schema)}.${quoteIdentifier(table)}`)
  }::regclass`;
  const changed = `ARRAY(SELECT a.attnum FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = ${relation} AND a.attname = ANY(${list(columns)}))`;
  const rows = await query(`
    SELECT CASE d.classid
             WHEN 'pg_catalog.pg_rewrite'::regclass THEN
               (SELECT pg_catalog.pg_describe_object('pg_catalog.pg_class'::regclass, r.ev_class, 0)
                  FROM pg_catalog.pg_rewrite r WHERE r.oid = d.objid)
             ELSE pg_catalog.pg_describe_object(d.classid, d.objid, 0) END AS object,
           NULL AS schema, NULL AS "table", NULL AS name
      FROM pg_catalog.pg_depend d
     WHERE d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = ${relation}
       AND d.refobjsubid = ANY(${changed})
       AND d.classid IN ('pg_catalog.pg_rewrite'::regclass, 'pg_catalog.pg_policy'::regclass,
                         'pg_catalog.pg_trigger'::regclass, 'pg_catalog.pg_proc'::regclass,
                         'pg_catalog.pg_publication_rel'::regclass,
                         'pg_catalog.pg_statistic_ext'::regclass)
    UNION
    SELECT pg_catalog.pg_describe_object('pg_catalog.pg_constraint'::regclass, o.oid, 0),
           c.relnamespace::regnamespace::text, c.relname, o.conname
      FROM pg_catalog.pg_constraint o JOIN pg_catalog.pg_class c ON c.oid = o.conrelid
     WHERE o.contype = 'f' AND (
       (o.confrelid = ${relation} AND (o.confkey && ${changed} OR EXISTS (
         SELECT 1 FROM pg_catalog.pg_class i
          WHERE i.oid = o.conindid AND i.relname = ANY(${list(definitions)}))))
       OR (o.conrelid = ${relation} AND o.conkey && ${changed}))
     ORDER BY 1`);
  return rows.map((row) => ({
    table,
    object: text(row.object),
    ...(row.name === null ? {} : {
      foreignKey: {
        schema: text(row.schema),
        table: text(row.table),
        name: text(row.name),
      },
    }),
  }));
}
