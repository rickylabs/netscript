/**
 * @module kernel/adapters/database/adoption/workspace/baseline
 *
 * Records the first migration of the space `public` in a database that has its tables already, so
 * that `netscript db migrate` starts with the next one.
 */

import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { type MigrationState, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import { AdoptPlanChangedError } from '../../../../application/database/adopt-prisma-database.ts';
import { type AppSchemaComparison, compareAppSchema } from '../catalog/app-schema-comparison.ts';
import { type CatalogDatabase, inspectCatalog } from '../catalog/shadow-schema.ts';
import { pluginSpaceOf } from './app-schema-draft.ts';

/** First migration of the space `public`. */
export interface BaselineMigration {
  readonly id: string;
  readonly sql: string;
  readonly digest: string;
  readonly tables: readonly string[];
}

/** Migrations that a database recorded for one space, with their digests by ID. */
export type MigrationJournal = ReadonlyMap<string, string>;

/** Compare a finished migration, which cannot take over anything more, with the live database. */
export async function compareBaseline(
  database: CatalogDatabase,
  migration: BaselineMigration,
): Promise<AppSchemaComparison> {
  const comparison = await inspectCatalog(database, (inspector) =>
    compareAppSchema(inspector, {
      statements: splitPostgresSql(migration.sql),
      tables: migration.tables,
      isPluginTable: (table) => pluginSpaceOf(table) !== undefined,
    }));
  if (comparison.fromDatabase.length === 0) return comparison;
  const conflicts = [
    ...comparison.conflicts,
    ...comparison.fromDatabase.filter(({ expected }) => expected !== undefined),
  ];
  return {
    database: conflicts.length > 0 ? 'differs' : 'matches',
    conflicts,
    fromDatabase: [],
    onlyInDatabase: [
      ...comparison.onlyInDatabase,
      ...comparison.fromDatabase.filter(({ expected }) => expected === undefined),
    ],
    statements: [],
    outside: [],
  };
}

function openStore({ target, ownerUrl }: CatalogDatabase): ReturnType<
  typeof createPostgresMigrationStore
> {
  return createPostgresMigrationStore({
    target,
    connection: normalizePostgresConnectionString(ownerUrl),
  });
}

const journalOf = ({ journal }: MigrationState): MigrationJournal =>
  new Map(journal.map(({ id, digest }) => [id, digest]));

/** Read the journal of the space `public`. */
export async function readPublicJournal(database: CatalogDatabase): Promise<MigrationJournal> {
  await using store = openStore(database);
  return journalOf(await store.inspect('public'));
}

/** Say why a journal does not fit the first migration of a workspace. */
export function describeJournalConflict(
  { id, digest }: Pick<BaselineMigration, 'id' | 'digest'>,
  journal: MigrationJournal,
): string | undefined {
  const recorded = journal.get(id);
  if (recorded === digest || journal.size === 0) return undefined;
  return recorded === undefined
    ? `The database has other migrations of the space "public": ${
      [...journal.keys()].join(', ')
    }. ` +
      'Use the workspace that they belong to.'
    : `The database recorded another version of the migration "${id}". ` +
      'Use the workspace that adopted this database, or restore its files.';
}

/**
 * Record a migration as applied without running it.
 *
 * The journal and the tables are read again under the migration lock.
 *
 * @throws AdoptPlanChangedError when the database changed after the plan was made.
 */
export async function recordBaseline(
  database: CatalogDatabase,
  migration: BaselineMigration,
): Promise<void> {
  const { id, digest } = migration;
  await using store = openStore(database);
  await store.withLock(async (session) => {
    const journal = journalOf(await session.inspect('public'));
    if (journal.get(id) === digest) return;
    const { database: state } = await compareBaseline(database, migration);
    if (journal.size > 0 || state !== 'matches') throw new AdoptPlanChangedError('The database');
    await session.commit({ namespace: 'public', id, digest, statements: [] });
  });
}
