/**
 * @module templates/plugins/generate-plugin-db-schema
 *
 * Tier 1 generator for plugin Drizzle database space files.
 */

import { toCamelCase, toSnakeCase } from '@std/text';

/** Options for generating a plugin-local Drizzle database space module. */
export interface PluginDbSchemaOptions {
  /** Plugin name in kebab-case. */
  readonly pluginName: string;
  /** Optional PascalCase model prefix. */
  readonly pascalName?: string;
}

/** Generate `plugins/<name>/database/space.ts`. */
export function generatePluginDbSchema(options: PluginDbSchemaOptions): string {
  const snake = toSnakeCase(options.pluginName).replace(/[^a-z0-9_]+/g, '_');
  const spaceId = `ns_${snake}`;
  const tableSymbol = `${toCamelCase(options.pluginName)}Records`;
  const tableName = `${snake}_records`;
  return `/**
 * Drizzle PostgreSQL database space for the \`${options.pluginName}\` plugin.
 */

import { pgSchema, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';

export const pluginPgSchema = pgSchema(${JSON.stringify(spaceId)});

export const ${tableSymbol} = pluginPgSchema.table(${JSON.stringify(tableName)}, {
  id: varchar('id', { length: 191 }).primaryKey(),
  payload: text('payload').notNull(),
  createdAt: timestamp('created_at', { precision: 3, withTimezone: true }).defaultNow().notNull(),
});

export const schema = { ${tableSymbol} };

export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace(${JSON.stringify(spaceId)}, {
  schema,
  migrations: [],
  dependsOn: [],
  rls: { enabled: false },
});
`;
}
