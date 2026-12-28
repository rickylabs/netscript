/**
 * @module kernel/adapters/database/drizzle/adopt-rehearsal
 *
 * Runs the statements of a plan for one plugin space on empty tables, so that a statement that
 * PostgreSQL refuses is found before the first change.
 */

import { alignCatalog } from '../adoption/catalog/catalog-alignment.ts';
import { copyCatalog } from '../adoption/catalog/catalog-copy.ts';
import type { CatalogTable, SchemaCatalog } from '../adoption/catalog/schema-catalog.ts';
import { type CatalogInspector, ShadowStatementError } from '../adoption/catalog/shadow-schema.ts';
import { quoteIdentifier } from '../adoption/drizzle/schema-code.ts';
import { type AdoptSpaceStatements, checkTexts } from './adopt-sql-builder.ts';
import { findTableWork, readTableParts, type TableWork } from './adopt-lock-notice.ts';
import type { PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

/** Write the name of another schema for the one of the space. */
export function useSchema({ spaceId }: PluginAdoptSpaceSpec, sql: string, schema: string): string {
  return sql.replaceAll(new RegExp(`(?<![\\w$])${spaceId}(?![\\w$])`, 'g'), schema);
}

/** Name in the text of PostgreSQL. A quoted one can contain every word of the statement. */
const NAME = String.raw`(?:"(?:[^"]|"")+"|\w+)`;
/** Text of an index before its method. */
const INDEX_HEAD = new RegExp(
  `^(CREATE (?:UNIQUE )?INDEX ${NAME}) ON (?:ONLY )?(?:${NAME}\\.)?${NAME} USING `,
);
/** Own columns of a foreign key, without the names of the other table. */
const FOREIGN_KEY_COLUMNS = new RegExp(`^FOREIGN KEY \\(${NAME}(?:, ${NAME})*\\)`);

/** Read the names in the definition of an index, a constraint or a column, and its other words. */
function readNames(definition: string): ReadonlySet<string> {
  const text = definition.replace(INDEX_HEAD, '');
  return new Set(
    [...text.matchAll(/"((?:[^"]|"")+)"|[\w$]+/g)].map(([word, quoted]) =>
      quoted?.replaceAll('""', '"') ?? word
    ),
  );
}

/**
 * Choose the parts of a table that the plan changes, or at which a later migration can stop.
 *
 * @throws ShadowStatementError when the copy cannot have such a part.
 */
function selectParts(
  name: string,
  table: CatalogTable,
  { before, after, spaceTables, legacyColumns, stays }: {
    /** Table after the first planned migration. */
    readonly before: CatalogTable | undefined;
    /** Table after the last migration. */
    readonly after: CatalogTable | undefined;
    /** Tables that the copy has. */
    readonly spaceTables: { has(name: string): boolean };
    readonly legacyColumns: Readonly<Record<string, string>> | undefined;
    /** Definitions that stay on the table or go with a column, as `table definition`. */
    readonly stays: ReadonlySet<string>;
  },
): CatalogTable {
  const columns = new Set([
    ...before?.columns.keys() ?? [],
    ...after?.columns.keys() ?? [],
    ...Object.keys(legacyColumns ?? {}),
  ]);
  const laterColumns = [...after?.columns.keys() ?? []].filter((column) =>
    !before?.columns.has(column)
  );
  const hasPart = (target: CatalogTable | undefined, part: string): boolean =>
    target !== undefined && (target.constraints.has(part) || target.indexes.has(part));
  /** Text of the part for the copy, or `undefined` when the plan has nothing to do with it. */
  const readPart = (
    kind: string,
    part: string,
    { definition, references }: { readonly definition: string; readonly references?: string },
  ): string | undefined => {
    const names = readNames(FOREIGN_KEY_COLUMNS.exec(definition)?.[0] ?? definition);
    const isLater = (hasPart(after, part) && !hasPart(before, part)) ||
      laterColumns.some((column) => names.has(column));
    if (!isLater) {
      return stays.has(`${name} ${kind} ${quoteIdentifier(part)}`) ? undefined : definition;
    }
    const source = table.sources?.get(`${kind} ${part}`) ?? definition;
    if (source === '') {
      throw new ShadowStatementError(
        `The build of the index "${part}" did not finish. Drop it, and run this command again.`,
      );
    }
    if (references !== undefined && !spaceTables.has(references)) {
      throw new ShadowStatementError(
        `The foreign key "${part}" of the table "${name}" points to "${references}", which is ` +
          'not a table of the plugin. A migration of the plugin needs a column of this key. ' +
          'Drop the key, and run this command again.',
      );
    }
    names.forEach((column) => columns.add(column));
    return source.replace(INDEX_HEAD, (_, head) => `${head} ON ${quoteIdentifier(name)} USING `);
  };
  const constraints = new Map([...table.constraints].flatMap(([part, constraint]) => {
    const definition = readPart('constraint', part, constraint);
    return definition === undefined ? [] : [[part, { ...constraint, definition }] as const];
  }));
  const indexes = new Map([...table.indexes].flatMap(([part, text]) => {
    const definition = readPart('index', part, { definition: text });
    return definition === undefined ? [] : [[part, definition] as const];
  }));
  // The parts can name more columns, and a generated column needs the ones of its expression.
  for (const column of [...columns]) {
    const { generated } = table.columns.get(column) ?? {};
    if (generated) readNames(generated).forEach((base) => columns.add(base));
  }
  return {
    ...table,
    constraints,
    indexes,
    columns: new Map([...table.columns].filter(([column]) => columns.has(column))),
  };
}

/** What a run with empty tables shows. */
export interface Rehearsal {
  /** Why the plan does not work. */
  readonly refused?: string;
  /** What the plan does with the rows of the tables. */
  readonly work?: TableWork;
}

/** Run the whole plan once with empty tables, and compare the result with a new installation. */
export async function rehearse(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
  catalogs: {
    readonly live: SchemaCatalog;
    readonly wanted: SchemaCatalog;
    readonly final: SchemaCatalog;
  },
  first: AdoptSpaceStatements,
  later: readonly (readonly string[])[],
): Promise<Rehearsal> {
  const { live, wanted, final } = catalogs;
  const stays = new Set(
    [...first.kept, ...first.dropped].map(({ table, definition }) => `${table} ${definition}`),
  );
  const texts = checkTexts(spec);
  const targets = [...wanted.tables.values()].flatMap(({ constraints }) => [...constraints]);
  const textOf = (definition: string): string => {
    const name = targets.find(([, target]) => target.definition === definition)?.[0];
    return (name === undefined ? undefined : texts.get(name)) ?? definition;
  };
  let shadowName: string = spec.spaceId;
  try {
    const shadow = await inspector.shadow();
    shadowName = shadow.name;
    const tables = new Map([...live.tables].map(([name, table]) => [
      name,
      selectParts(name, table, {
        before: wanted.tables.get(name),
        after: final.tables.get(name),
        spaceTables: live.tables,
        legacyColumns: spec.legacyOnlyColumns[name],
        stays,
      }),
    ]));
    await shadow.run(copyCatalog({ ...live, tables }, textOf));
    const before = await readTableParts(inspector.query, shadow.name);
    for (const statements of [first.statements, ...later]) {
      await shadow.run(statements.map((statement) => useSchema(spec, statement, shadow.name)));
    }
    const work = findTableWork(
      before,
      await readTableParts(inspector.query, shadow.name),
      [...first.statements, ...later.flat()],
      spec.spaceId,
    );
    const result = await shadow.read();
    for (const [name, { columns }] of final.tables) {
      const found = result.tables.get(name);
      const missing = [...columns.keys()].find((column) => !found?.columns.has(column));
      if (!found || missing !== undefined) {
        return {
          refused: `The planned statements do not create ${
            found ? `the column "${missing}" of ` : ''
          }the table "${name}".`,
        };
      }
      for (const [column, wantedColumn] of columns) {
        if (found.columns.get(column)!.type === wantedColumn.type) continue;
        return {
          refused: `The planned statements give the column "${name}"."${column}" another type.`,
        };
      }
    }
    const [open] = alignCatalog(result, final, { emptyTables: true }).statements;
    return open === undefined
      ? { work }
      : { refused: `The planned statements are not complete. This one is missing: ${open}` };
  } catch (error) {
    if (error instanceof ShadowStatementError) {
      return { refused: error.message.replaceAll(shadowName, spec.spaceId) };
    }
    throw error;
  }
}
