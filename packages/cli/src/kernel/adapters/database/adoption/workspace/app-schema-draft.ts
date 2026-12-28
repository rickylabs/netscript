/**
 * @module kernel/adapters/database/adoption/workspace/app-schema-draft
 *
 * Converts the Prisma schema of an application into the parts of the space `public`, and compares
 * them with the live database. Nothing is written.
 */

import { runKit } from '@netscript/database-drizzle/control-plane';
import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import type { PrismaSource } from '@netscript/database-drizzle/prisma-source';
import type {
  AdoptPluginModel,
  AdoptSchemaModel,
  AdoptSchemaProblem,
  AdoptWorkspaceRequest,
} from '../../../../application/database/adopt-schema-plan.ts';
import { renderSpaceSnapshotJson } from '../../drizzle/control-plane-adapter.ts';
import { readKitSnapshotCatalog } from '../../drizzle/kit-snapshot.ts';
import { PLUGIN_ADOPT_CATALOG } from '../../drizzle/plugin-adopt-catalog.ts';
import { type AppSchemaComparison, compareAppSchema } from '../catalog/app-schema-comparison.ts';
import { inspectCatalog, ShadowStatementError } from '../catalog/shadow-schema.ts';
import { emitDrizzleSchema, emitZodDtos } from '../drizzle/schema-emitter.ts';
import type { ResolvedSchema } from '../prisma/resolved-schema.ts';
import { type PrismaSchemaResolution, resolvePrismaSchema } from '../prisma/schema-resolver.ts';
import type { PublicSpaceFiles } from './workspace-files.ts';

/** ID of the migration that creates the adopted tables in a new database. */
export const BASELINE_ID = '0001_init';

/** Converted application schema. */
export interface AppSchemaDraft {
  readonly models: readonly AdoptSchemaModel[];
  readonly pluginModels: readonly AdoptPluginModel[];
  readonly problems: readonly AdoptSchemaProblem[];
  /** PostgreSQL extensions that a new database needs. */
  readonly extensions: readonly string[];
  /** Absent when the schema has only plugin models, or a problem stops the conversion. */
  readonly space?: PublicSpaceFiles;
  readonly comparison?: AppSchemaComparison;
}

/** Return the space of the first-party plugin that owned a table in `public`. */
export function pluginSpaceOf(table: string): string | undefined {
  return PLUGIN_ADOPT_CATALOG.find(({ legacyTables }) => legacyTables.includes(table))?.spaceId;
}

/** Report `.prisma` files outside the schema, because their models would be missing. */
function reportUnreadFiles(source: PrismaSource): readonly AdoptSchemaProblem[] {
  return source.unread.map(({ file }) => ({
    file,
    message: source.location === undefined
      ? 'This file is not part of a Prisma schema. Set its folder as `schema` in the Prisma config file.'
      : `Prisma does not read this file, because it is outside ${source.location}. Move it there or delete it.`,
  }));
}

/** Report what a new database would lack, because the Prisma schema does not have it. */
function reportOutsideObjects(
  comparison: AppSchemaComparison,
  models: readonly AdoptSchemaModel[],
  fallback: string,
): readonly AdoptSchemaProblem[] {
  return comparison.outside.map(({ table, part, object }) => {
    const model = models.find((entry) => entry.table === table);
    return {
      file: model?.file ?? fallback,
      ...(model && { model: model.model }),
      message: `The ${part} needs the ${object}, which the Prisma schema does not have. ` +
        'Replace this part, or remove it from the database and the schema.',
    };
  });
}

/** Check with a second reading that no model of the files is missing in the result. */
function reportMissingModels(
  source: PrismaSource,
  resolution: PrismaSchemaResolution,
  tables: ReadonlySet<string>,
): readonly AdoptSchemaProblem[] {
  const converted = new Set(
    [...resolution.models.filter(({ table }) => tables.has(table)), ...resolution.pluginModels]
      .map(({ file, model }) => `${file}\n${model}`),
  );
  return source.files.flatMap(({ file, content }) =>
    [...content.matchAll(/^[ \t]*model[ \t]+(\w+)/gm)]
      .filter(([, model]) => !converted.has(`${file}\n${model}`))
      .map(([, model]) => ({
        file,
        model,
        message: 'The generated schema does not have this model.',
      }))
  );
}

/** Give each enum the order of its labels in the database, because Prisma adds new ones last. */
function useLiveEnumOrder(
  schema: ResolvedSchema,
  live: ReadonlyMap<string, readonly string[]>,
): ResolvedSchema {
  return {
    ...schema,
    enums: schema.enums.map((entry) => {
      const order = live.get(entry.name) ?? [];
      const labels = [...entry.labels].sort(([, left], [, right]) =>
        order.indexOf(left) - order.indexOf(right)
      );
      return labels.every(([, label]) => order.includes(label))
        ? { ...entry, labels: new Map(labels) }
        : entry;
    }),
  };
}

interface GeneratedMigration {
  readonly schema: string;
  readonly sql: string;
  readonly kitSnapshot: string;
}

async function generateMigration(schema: ResolvedSchema): Promise<GeneratedMigration | undefined> {
  const source = emitDrizzleSchema(schema);
  const result = await runKit({
    operation: 'generate',
    dialect: 'postgres',
    space: 'public',
    name: 'init',
    schema: source,
    migrations: {},
  });
  if (result.status !== 'ok') return undefined;
  const file = (name: string): string | undefined =>
    Object.entries(result.files).find(([path]) => path.endsWith(name))?.[1];
  const sql = file('/migration.sql');
  const kitSnapshot = file('/snapshot.json');
  return sql === undefined || kitSnapshot === undefined ? undefined : {
    schema: source,
    // Migrations cannot install extensions, because that is the task of an administrator.
    sql: schema.extensions.length === 0
      ? sql
      : `-- Install these extensions in a new database first: ${
        schema.extensions.join(', ')
      }\n${sql}`,
    kitSnapshot,
  };
}

function appendStatements(sql: string, statements: readonly string[]): string {
  if (statements.length === 0) return sql;
  return [
    sql.trimEnd(),
    '--> statement-breakpoint',
    '-- These definitions come from the database that was adopted.',
    `${statements.map((statement) => `${statement};`).join('\n--> statement-breakpoint\n')}\n`,
  ].join('\n');
}

/**
 * Convert the Prisma schema and compare it with the live database.
 *
 * @param source Files of the schema.
 * @param database Target name, URL of the database owner, and tables that the plugin spaces take.
 */
export async function draftAppSchema(
  source: PrismaSource,
  database: Pick<AdoptWorkspaceRequest, 'target' | 'ownerUrl' | 'pluginTables'>,
): Promise<AppSchemaDraft> {
  const resolution = resolvePrismaSchema(source.files, {
    spaceOf: pluginSpaceOf,
    isTaken: (table) => database.pluginTables.includes(table),
  });
  const { models, pluginModels } = resolution;
  const { extensions } = resolution.schema;
  const problems = [
    ...source.problems,
    ...reportUnreadFiles(source),
    ...resolution.problems,
  ];
  const { schema } = resolution;
  if (problems.length > 0 || (schema.tables.length === 0 && schema.enums.length === 0)) {
    const missing = problems.length > 0 ? [] : reportMissingModels(source, resolution, new Set());
    return { models, pluginModels, extensions, problems: [...problems, ...missing] };
  }
  const location = source.location ?? source.files[0].file;
  const failed = (message: string): AppSchemaDraft => ({
    models,
    pluginModels,
    extensions,
    problems: [{ file: location, message }],
  });

  const { enums } = await inspectCatalog(database, (inspector) => inspector.read('public'));
  const ordered = useLiveEnumOrder(schema, enums);
  const migration = await generateMigration(ordered);
  const catalog = migration && readKitSnapshotCatalog(migration.kitSnapshot);
  if (!migration || !catalog) {
    return failed('Drizzle Kit could not create a migration from the generated schema.');
  }
  const missing = reportMissingModels(source, resolution, new Set(catalog.keys()));
  if (missing.length > 0) return { models, pluginModels, extensions, problems: missing };

  try {
    const comparison = await inspectCatalog(database, (inspector) =>
      compareAppSchema(inspector, {
        statements: splitPostgresSql(migration.sql),
        tables: schema.tables.map(({ name }) => name),
        isPluginTable: (table) => pluginSpaceOf(table) !== undefined,
        needsTables: true,
      }));
    return {
      models,
      pluginModels,
      extensions,
      problems: reportOutsideObjects(comparison, models, location),
      comparison,
      space: {
        schema: migration.schema,
        dto: emitZodDtos(ordered),
        snapshot: renderSpaceSnapshotJson('public', 'postgres', catalog),
        migration: {
          id: BASELINE_ID,
          sql: appendStatements(migration.sql, comparison.statements),
          kitSnapshot: migration.kitSnapshot,
        },
      },
    };
  } catch (error) {
    if (!(error instanceof ShadowStatementError)) throw error;
    return failed(error.message);
  }
}
