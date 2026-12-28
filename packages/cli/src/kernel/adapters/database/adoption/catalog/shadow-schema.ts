/**
 * @module kernel/adapters/database/adoption/catalog/shadow-schema
 *
 * Runs migrations in a temporary schema of the live database, so that PostgreSQL itself says what
 * they create. The transaction is always rolled back, and no table of the application is locked.
 */

import { sql } from 'drizzle-orm';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { maskSql } from '../../drizzle/source-text.ts';
import { quoteIdentifier, sqlLiteral } from '../drizzle/schema-code.ts';
import { type OutsideReference, readOutsideReferences } from './catalog-dependencies.ts';
import { type CatalogQuery, readSchemaCatalog, type SchemaCatalog } from './schema-catalog.ts';

const INSPECT_SPACE = 'ns_adopt_inspect';

/** The live database refuses a statement for a shadow schema. The message has the reason. */
export class ShadowStatementError extends Error {
  /** Name the reason, and keep the original error. */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ShadowStatementError';
  }
}

/** Database that is inspected or changed. */
export interface CatalogDatabase {
  readonly target: string;
  /** URL of the database owner. */
  readonly ownerUrl: string;
}

/** Schema in which migrations can run without a trace. */
export interface ShadowSchema {
  readonly name: string;
  /**
   * Run statements whose names have no schema.
   *
   * A statement that fails undoes all of them, and the inspection can continue.
   *
   * @throws ShadowStatementError with the statement that failed.
   */
  run(statements: readonly string[]): Promise<void>;
  read(): Promise<SchemaCatalog>;
  /** Find what the schema needs from outside, such as a sequence of the application. */
  outsideReferences(): Promise<readonly OutsideReference[]>;
}

/** Reads the live database, and creates shadow schemas next to it. */
export interface CatalogInspector {
  /** Read a schema of the live database. */
  read(schema: string): Promise<SchemaCatalog>;
  /** Create an empty schema that ends with the inspection. */
  shadow(): Promise<ShadowSchema>;
  readonly query: CatalogQuery;
}

/** Run work in one transaction of the database owner. */
async function withTransaction(
  { target, ownerUrl }: CatalogDatabase,
  work: (query: CatalogQuery) => Promise<void>,
): Promise<void> {
  const handle = await defineDatabase({
    targets: {
      [target]: postgres({ connection: normalizePostgresConnectionString(ownerUrl), max: 1 }),
    },
    spaces: {
      [target]: [
        defineDbSpace(INSPECT_SPACE, { schema: {}, migrations: [], rls: { enabled: false } }),
      ],
    },
  }).connect();
  try {
    await handle.transaction(
      () =>
        handle.spaces[INSPECT_SPACE]!.execute((db) =>
          work(async (statement) =>
            (await db.execute(sql.raw(statement))).rows as Record<string, unknown>[]
          )
        ),
      { spaces: [INSPECT_SPACE] },
    );
  } finally {
    await handle.close();
  }
}

async function lookIn(query: CatalogQuery, ...schemas: readonly string[]): Promise<void> {
  await query(`SET LOCAL search_path = ${schemas.map(quoteIdentifier).join(', ')}`);
}

/**
 * Run a `DO` block, which can stop itself with `RAISE EXCEPTION`.
 *
 * @returns The text of that exception, which the errors of a query do not have, or `undefined`.
 */
async function runBlock(query: CatalogQuery, block: string): Promise<string | undefined> {
  const quote = `$ns_adopt_${crypto.randomUUID().replaceAll('-', '')}$`;
  await query(`
    DO ${quote}
    DECLARE reason text; hint text;
    BEGIN
      PERFORM set_config('ns_adopt.refusal', '', true);
      EXECUTE ${sqlLiteral(block)};
    EXCEPTION WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS reason = MESSAGE_TEXT, hint = PG_EXCEPTION_HINT;
      PERFORM set_config(
        'ns_adopt.refusal', 'Stopped: ' || concat_ws(E'\\n', reason, nullif(hint, '')), true);
    END ${quote}`);
  const [row] = await query(`SELECT current_setting('ns_adopt.refusal', true) AS reason`);
  return /^Stopped: ([^]*)$/.exec(String(row?.reason))?.[1];
}

/** Run statements, and undo all of them when one fails. */
async function runStatements(query: CatalogQuery, statements: readonly string[]): Promise<void> {
  await query('SAVEPOINT ns_adopt');
  for (const statement of statements) {
    let refusal: string | undefined;
    try {
      if (/^\s*DO\b/i.test(maskSql(statement))) refusal = await runBlock(query, statement);
      else await query(statement);
    } catch (cause) {
      await query('ROLLBACK TO SAVEPOINT ns_adopt');
      throw new ShadowStatementError(
        `PostgreSQL refuses this statement: ${statement} (${
          cause instanceof Error ? cause.message : cause
        })`,
        { cause },
      );
    }
    if (refusal !== undefined) {
      await query('ROLLBACK TO SAVEPOINT ns_adopt');
      throw new ShadowStatementError(refusal || `This statement stops itself: ${statement}`);
    }
  }
  await query('RELEASE SAVEPOINT ns_adopt');
}

async function createShadow(query: CatalogQuery): Promise<ShadowSchema> {
  const [user] = await query(`
    SELECT current_user AS name, current_database() AS database,
           pg_catalog.has_database_privilege(current_database(), 'CREATE') AS "canCreate"`);
  if (user?.canCreate !== true) {
    throw new ShadowStatementError(
      `The user "${user?.name}" needs the CREATE privilege on the database "${user?.database}", ` +
        'because the command creates PostgreSQL schemas.',
    );
  }
  const name = `ns_shadow_${crypto.randomUUID().replaceAll('-', '')}`;
  await runStatements(query, [`CREATE SCHEMA ${quoteIdentifier(name)}`]);
  return {
    name,
    async run(statements) {
      await lookIn(query, name, 'public');
      await runStatements(query, statements);
    },
    async read() {
      await lookIn(query, name, 'public');
      return await readSchemaCatalog(query, name);
    },
    async outsideReferences() {
      await lookIn(query, name, 'public');
      return await readOutsideReferences(query, name);
    },
  };
}

/**
 * Inspect a database in one transaction that is rolled back at the end.
 *
 * @param database Target name and URL of the database owner.
 * @param work Reads catalogs and fills shadow schemas.
 */
export async function inspectCatalog<T>(
  database: CatalogDatabase,
  work: (inspector: CatalogInspector) => Promise<T>,
): Promise<T> {
  let outcome: { readonly result: T } | undefined;
  try {
    await withTransaction(database, async (query) => {
      const result = await work({
        query,
        async read(schema) {
          await lookIn(query, schema);
          return await readSchemaCatalog(query, schema);
        },
        shadow: () => createShadow(query),
      });
      outcome = { result };
      // A transaction only rolls back when its work fails.
      throw new Error('Roll back the catalog inspection.');
    });
  } catch (error) {
    if (!outcome) throw error;
  }
  return outcome!.result;
}

/** Run statements in one transaction, with the given schema first in the search path. */
export async function changeSchema(
  database: CatalogDatabase,
  schema: string,
  statements: readonly string[],
): Promise<void> {
  await withTransaction(database, async (query) => {
    await lookIn(query, schema, 'pg_catalog');
    for (const statement of statements) await query(statement);
  });
}
