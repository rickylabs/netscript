/**
 * @module kernel/adapters/database/adoption/workspace/baseline
 *
 * Records the first migration of the space `public` in a database that has its tables already, so
 * that `netscript db migrate` starts with the next one.
 */

import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { migrationDigest, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import type { AdoptBaseline } from '../../../../application/database/adopt-schema-plan.ts';
import { type AppSchemaComparison, compareAppSchema } from '../catalog/app-schema-comparison.ts';
import { inspectCatalog } from '../catalog/shadow-schema.ts';
import { quoteIdentifier, sqlLiteral } from '../drizzle/schema-code.ts';
import { pluginSpaceOf } from './app-schema-draft.ts';

/** First migration of the space `public`. */
export interface BaselineMigration {
  readonly id: string;
  readonly sql: string;
  readonly tables: readonly string[];
}

/** Database that is adopted. */
export interface AdoptDatabase {
  readonly target: string;
  readonly ownerUrl: string;
}

/** Compare a finished migration, which cannot take over anything more, with the live database. */
export async function compareBaseline(
  database: AdoptDatabase,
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
  };
}

/** Read whether the journal of the space `public` has a migration. */
export async function isRecorded(
  database: AdoptDatabase,
  migration: Pick<BaselineMigration, 'id' | 'sql'>,
): Promise<boolean> {
  await using store = createPostgresMigrationStore({
    target: database.target,
    connection: normalizePostgresConnectionString(database.ownerUrl),
  });
  const { journal } = await store.inspect('public');
  const digest = await migrationDigest(migration.sql);
  return journal.some((entry) => entry.id === migration.id && entry.digest === digest);
}

/**
 * Record a migration as applied without running it.
 *
 * The database is compared again under the migration lock, because a person can take a while to
 * confirm the plan.
 */
export async function recordBaseline(
  database: AdoptDatabase,
  migration: BaselineMigration,
): Promise<AdoptBaseline> {
  const { target } = database;
  const digest = await migrationDigest(migration.sql);
  await using store = createPostgresMigrationStore({
    target,
    connection: normalizePostgresConnectionString(database.ownerUrl),
  });
  return await store.withLock(async (session) => {
    const { journal } = await session.inspect('public');
    const entry = journal.find(({ id }) => id === migration.id);
    if (entry?.digest === digest) return { migration: migration.id, status: 'present' };
    const { database: state } = await compareBaseline(database, migration);
    if (state === 'empty') return { migration: migration.id, status: 'pending' };
    if (state === 'differs') throw new DbError('db.policy.denied', { target });
    await session.commit({
      namespace: 'public',
      id: migration.id,
      digest,
      // A first run that stopped before its end can have recorded an earlier version of the file.
      statements: entry
        ? [
          `DELETE FROM ${quoteIdentifier('public')}.${quoteIdentifier('__ns_migrations')} ` +
          `WHERE id = ${sqlLiteral(migration.id)}`,
        ]
        : [],
    });
    return { migration: migration.id, status: 'recorded' };
  });
}
