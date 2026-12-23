/**
 * @module templates/plugins/generate-plugin-db-schema
 *
 * Tier 1 generators for plugin-local Drizzle database schema and space files.
 */

import { toCamelCase, toSnakeCase } from '@std/text';
import type { DbEngine } from '../../domain/db-engine.ts';

/** Options for generating plugin-local Drizzle database space files. */
export interface PluginDbSchemaOptions {
  /** Plugin name in kebab-case. */
  readonly pluginName: string;
  /** Optional PascalCase model prefix. */
  readonly pascalName?: string;
  /** Target Drizzle database engine (defaults to `'postgres'`). */
  readonly engine?: DbEngine;
}

/** Generate `plugins/<name>/database/schema.ts` for the target engine dialect. */
export function generatePluginDbSchemaFile(options: PluginDbSchemaOptions): string {
  const engine = options.engine ?? 'postgres';
  const snake = toSnakeCase(options.pluginName).replace(/[^a-z0-9_]+/g, '_');
  const spaceId = `ns_${snake}`;
  const tableSymbol = `${toCamelCase(options.pluginName)}Records`;
  const tableName = `${snake}_records`;

  if (engine === 'sqlite' || engine === 'turso') {
    const label = engine === 'turso' ? 'Turso' : 'SQLite';
    return `/**
 * Drizzle ${label} schema for the \`${options.pluginName}\` plugin.
 */

import { sql } from 'drizzle-orm';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const ${tableSymbol} = sqliteTable(${JSON.stringify(`${spaceId}__${tableName}`)}, {
  id: text('id').primaryKey(),
  payload: text('payload').notNull(),
  createdAt: text('created_at').default(sql\`CURRENT_TIMESTAMP\`).notNull(),
});
`;
  }

  if (engine === 'mysql') {
    return `/**
 * Drizzle MySQL schema for the \`${options.pluginName}\` plugin.
 */

import { mysqlTable, text, timestamp, varchar } from 'drizzle-orm/mysql-core';

export const ${tableSymbol} = mysqlTable(${JSON.stringify(`${spaceId}__${tableName}`)}, {
  id: varchar('id', { length: 191 }).primaryKey(),
  payload: text('payload').notNull(),
  createdAt: timestamp('created_at', { fsp: 3 }).defaultNow().notNull(),
});
`;
  }

  if (engine === 'mssql') {
    return `/**
 * Drizzle SQL Server schema for the \`${options.pluginName}\` plugin.
 */

import { datetime2, mssqlSchema, nvarchar } from 'drizzle-orm/mssql-core';

export const pluginMssqlSchema = mssqlSchema(${JSON.stringify(spaceId)});

export const ${tableSymbol} = pluginMssqlSchema.table(${JSON.stringify(tableName)}, {
  id: nvarchar('id', { length: 191 }).primaryKey(),
  payload: nvarchar('payload', { length: 'max' }).notNull(),
  createdAt: datetime2('created_at', { precision: 3 }).defaultNow().notNull(),
});
`;
  }

  return `/**
 * Drizzle PostgreSQL schema for the \`${options.pluginName}\` plugin.
 */

import { pgSchema, text, timestamp, varchar } from 'drizzle-orm/pg-core';

export const pluginPgSchema = pgSchema(${JSON.stringify(spaceId)});

export const ${tableSymbol} = pluginPgSchema.table(${JSON.stringify(tableName)}, {
  id: varchar('id', { length: 191 }).primaryKey(),
  payload: text('payload').notNull(),
  createdAt: timestamp('created_at', { precision: 3, withTimezone: true }).defaultNow().notNull(),
});
`;
}

/** Generate `plugins/<name>/database/space.ts` referencing `./schema.ts`. */
export function generatePluginDbSchema(options: PluginDbSchemaOptions): string {
  const engine = options.engine ?? 'postgres';
  const snake = toSnakeCase(options.pluginName).replace(/[^a-z0-9_]+/g, '_');
  const spaceId = `ns_${snake}`;
  const rlsLine = engine === 'postgres' ? '\n  rls: { enabled: false },' : '';
  return `/**
 * Drizzle database space descriptor for the \`${options.pluginName}\` plugin.
 */

import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';
import * as schema from './schema.ts';

export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace(${JSON.stringify(spaceId)}, {
  dialect: ${JSON.stringify(engine)},
  schema,
  migrations: [],
  dependsOn: [],${rlsLine}
});
`;
}
