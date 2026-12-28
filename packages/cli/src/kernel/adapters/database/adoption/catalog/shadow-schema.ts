/**
 * @module kernel/adapters/database/adoption/catalog/shadow-schema
 *
 * Runs migrations in a temporary schema of the live database, so that PostgreSQL itself says what
 * they create. The transaction is always rolled back, and no table of the application is locked.
 */

import { sql } from 'drizzle-orm';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { quoteIdentifier } from '../drizzle/schema-code.ts';
import { type CatalogQuery, readSchemaCatalog, type SchemaCatalog } from './schema-catalog.ts';

const INSPECT_SPACE = 'ns_adopt_inspect';

/** A statement that the live database refuses. */
export class ShadowStatementError extends Error {
  /**
   * @param statement Statement that failed.
   * @param options Original error.
   */
  constructor(readonly statement: string, options: ErrorOptions) {
    super(`PostgreSQL refuses this statement: ${statement}`, options);
    this.name = 'ShadowStatementError';
  }
}

/** Schema in which migrations can run without a trace. */
export interface ShadowSchema {
  readonly name: string;
  /** Run statements whose names have no schema. */
  run(statements: readonly string[]): Promise<void>;
  read(): Promise<SchemaCatalog>;
}

/** Reads the live database, and creates shadow schemas next to it. */
export interface CatalogInspector {
  /** Read a schema of the live database. */
  read(schema: string): Promise<SchemaCatalog>;
  /** Create an empty schema that ends with the inspection. */
  shadow(): Promise<ShadowSchema>;
  readonly query: CatalogQuery;
}

/**
 * Inspect a database in one transaction that is rolled back at the end.
 *
 * @param options Target name and URL of the database owner.
 * @param work Reads catalogs and fills shadow schemas.
 */
export async function inspectCatalog<T>(
  options: { readonly target: string; readonly ownerUrl: string },
  work: (inspector: CatalogInspector) => Promise<T>,
): Promise<T> {
  const connection = normalizePostgresConnectionString(options.ownerUrl);
  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection, max: 1 }) },
    spaces: {
      [options.target]: [
        defineDbSpace(INSPECT_SPACE, { schema: {}, migrations: [], rls: { enabled: false } }),
      ],
    },
  }).connect();
  try {
    let outcome: { readonly result: T } | undefined;
    try {
      await handle.transaction(() =>
        handle.spaces[INSPECT_SPACE]!.execute(async (db) => {
          const query: CatalogQuery = async (statement) =>
            (await db.execute(sql.raw(statement))).rows as Record<string, unknown>[];
          const lookIn = async (...schemas: readonly string[]): Promise<void> => {
            await query(`SET LOCAL search_path = ${schemas.map(quoteIdentifier).join(', ')}`);
          };
          outcome = {
            result: await work({
              query,
              async read(schema) {
                await lookIn(schema);
                return await readSchemaCatalog(query, schema);
              },
              async shadow() {
                const name = `ns_shadow_${crypto.randomUUID().replaceAll('-', '')}`;
                await query(`CREATE SCHEMA ${quoteIdentifier(name)}`);
                return {
                  name,
                  async run(statements) {
                    await lookIn(name, 'public');
                    for (const statement of statements) {
                      try {
                        await query(statement);
                      } catch (cause) {
                        throw new ShadowStatementError(statement, { cause });
                      }
                    }
                  },
                  async read() {
                    await lookIn(name, 'public');
                    return await readSchemaCatalog(query, name);
                  },
                };
              },
            }),
          };
          // A transaction only rolls back when its work fails.
          throw new Error('Roll back the catalog inspection.');
        }), { spaces: [INSPECT_SPACE] });
    } catch (error) {
      if (!outcome) throw error;
    }
    return outcome!.result;
  } finally {
    await handle.close();
  }
}
