/**
 * @module kernel/adapters/database/adoption/prisma/schema-resolver
 *
 * Turns the parsed files of one Prisma schema into tables, enums and relations. Everything that the
 * converter cannot keep is reported, never skipped.
 */

import type {
  AdoptPluginModel,
  AdoptSchemaModel,
  AdoptSchemaProblem,
} from '../../../../application/database/adopt-schema-plan.ts';
import { SchemaCode, toCamel } from '../drizzle/schema-code.ts';
import { type ColumnContext, isColumnField, resolveColumn } from './column-resolver.ts';
import { primaryKeyFields, resolveIndexes } from './index-resolver.ts';
import { resolveRelations } from './relation-resolver.ts';
import type { ResolvedEnum, ResolvedSchema, ResolvedTable } from './resolved-schema.ts';
import { readName, SchemaDiagnostics } from './schema-diagnostics.ts';
import {
  parsePrismaBlocks,
  type PrismaBlock,
  type PrismaEnumBlock,
  type PrismaModelBlock,
  type PrismaSettingsBlock,
} from './schema-parser.ts';
import { PrismaSyntaxError } from './schema-lexer.ts';

/** Text of one `.prisma` file. */
export interface PrismaSchemaText {
  readonly file: string;
  readonly content: string;
}

/** Result of resolving a Prisma schema. */
export interface PrismaSchemaResolution {
  readonly schema: ResolvedSchema;
  readonly models: readonly AdoptSchemaModel[];
  readonly pluginModels: readonly AdoptPluginModel[];
  readonly problems: readonly AdoptSchemaProblem[];
}

/** Tables of the first-party plugins. */
export interface PluginTables {
  /** Space of the plugin that has a table with this name, if any. */
  spaceOf(table: string): string | undefined;
  /** Whether the database has this table and the space of the plugin takes it. */
  isTaken(table: string): boolean;
}

function parseFiles(
  files: readonly PrismaSchemaText[],
  diagnostics: SchemaDiagnostics,
): readonly PrismaBlock[] {
  return files.flatMap(({ file, content }) => {
    try {
      return parsePrismaBlocks(content, file);
    } catch (error) {
      if (!(error instanceof PrismaSyntaxError)) throw error;
      diagnostics.at({ file, line: error.line })(error.message);
      return [];
    }
  });
}

/** Read the datasource. Its name starts the name of each native type attribute. */
function readDatasource(
  blocks: readonly PrismaBlock[],
  diagnostics: SchemaDiagnostics,
): { readonly name: string; readonly foreignKeys: boolean; readonly extensions: string[] } {
  const datasource = blocks.find((block): block is PrismaSettingsBlock =>
    block.kind === 'datasource'
  );
  if (!datasource) return { name: 'db', foreignKeys: true, extensions: [] };
  const report = diagnostics.at({ file: datasource.file, line: datasource.line });
  const provider = datasource.settings.get('provider');
  if (
    provider?.kind !== 'string' || !['postgresql', 'postgres'].includes(provider.text)
  ) {
    report('The datasource must have the provider "postgresql".');
  }
  const mode = datasource.settings.get('relationMode');
  const extensions = datasource.settings.get('extensions');
  const names: string[] = [];
  if (extensions?.kind === 'list') {
    for (const item of extensions.items) {
      if (item.kind !== 'name' && item.kind !== 'call') {
        report('An extension of the datasource is not supported.');
        continue;
      }
      const mapped = item.kind === 'call'
        ? item.args.find((argument) => argument.name === 'map')?.value
        : undefined;
      names.push(mapped?.kind === 'string' ? mapped.text : item.text);
    }
  }
  return {
    name: datasource.name,
    foreignKeys: !(mode?.kind === 'string' && mode.text === 'prisma'),
    extensions: names,
  };
}

function resolveEnum(
  block: PrismaEnumBlock,
  code: SchemaCode,
  diagnostics: SchemaDiagnostics,
): ResolvedEnum {
  const report = diagnostics.at(block);
  requirePublic(block, diagnostics);
  for (const attribute of block.attributes) {
    if (!['map', 'schema'].includes(attribute.name)) {
      report(`The attribute @@${attribute.name} is not supported.`, attribute.line);
    }
  }
  if (block.values.length === 0) report('The enum has no values.');
  return {
    model: block.name,
    name: readName(block.attributes, 'map', report) ?? block.name,
    symbol: code.symbol(`${toCamel(block.name)}Enum`, 'Type'),
    labels: new Map(block.values.map((value) => [
      value.name,
      readName(value.attributes, 'map', report) ?? value.name,
    ])),
  };
}

/** Report a block of another PostgreSQL schema, and say whether it is in `public`. */
function requirePublic(
  block: PrismaEnumBlock | PrismaModelBlock,
  diagnostics: SchemaDiagnostics,
): boolean {
  const report = diagnostics.at(block);
  const schema = readName(block.attributes, 'schema', report);
  if (schema === undefined || schema === 'public') return true;
  report(`It is in the PostgreSQL schema "${schema}". Only the schema "public" can be adopted.`);
  return false;
}

function resolveTable(block: PrismaModelBlock, name: string, code: SchemaCode): ResolvedTable {
  return {
    block,
    name,
    symbol: code.symbol(toCamel(block.name), 'Table'),
    columns: [],
    indexes: [],
    foreignKeys: [],
    relations: [],
  };
}

function resolveFields(
  table: ResolvedTable,
  context: ColumnContext,
  models: ReadonlySet<string>,
  diagnostics: SchemaDiagnostics,
): void {
  const block = table.block!;
  const keyFields = primaryKeyFields(block);
  for (const field of block.fields) {
    const report = diagnostics.at(block, field);
    if (isColumnField(field, context.enums)) {
      const column = resolveColumn(field, keyFields.has(field.name), context, report);
      if (column) table.columns.push(column);
    } else if (!models.has(field.type)) {
      report(`The type "${field.type}" is unknown.`);
    } else {
      for (const { name, line } of field.attributes) {
        if (name !== 'relation' && name !== 'ignore') {
          report(`The attribute @${name} is not supported on a relation.`, line);
        }
      }
    }
  }
  resolveIndexes(block, table, (field) => diagnostics.at(block, field));
}

/** Report two blocks or two tables with the same name. */
function reportDuplicates(
  blocks: readonly (PrismaEnumBlock | PrismaModelBlock)[],
  nameOf: (block: PrismaEnumBlock | PrismaModelBlock) => string,
  what: string,
  diagnostics: SchemaDiagnostics,
): void {
  const seen = new Map<string, string>();
  for (const block of blocks) {
    const name = nameOf(block);
    const first = seen.get(name);
    if (first === undefined) seen.set(name, block.file);
    else diagnostics.at(block)(`The ${what} "${name}" is also in ${first}.`);
  }
}

/**
 * Resolve a Prisma schema.
 *
 * @param files Files of the schema.
 * @param plugins Tables that belong to a plugin.
 * @returns The application schema, its models, and every reason not to convert it.
 */
export function resolvePrismaSchema(
  files: readonly PrismaSchemaText[],
  plugins: PluginTables,
): PrismaSchemaResolution {
  const diagnostics = new SchemaDiagnostics();
  const blocks = parseFiles(files, diagnostics);
  const datasource = readDatasource(blocks, diagnostics);
  const code = new SchemaCode();
  const enumBlocks = blocks.filter((block) => block.kind === 'enum');
  const modelBlocks: PrismaModelBlock[] = [];
  for (const block of blocks) {
    if (block.kind === 'model') modelBlocks.push(block);
    else if (block.kind === 'view') {
      diagnostics.at(block)(
        'A view cannot be converted. Remove this block and declare the view with `pgView` afterwards.',
      );
    } else if (block.kind === 'type') {
      diagnostics.at(block)('PostgreSQL has no composite types in Prisma.');
    }
  }
  reportDuplicates([...enumBlocks, ...modelBlocks], ({ name }) => name, 'name', diagnostics);

  const tableName = (block: PrismaModelBlock | PrismaEnumBlock): string =>
    readName(block.attributes, 'map', diagnostics.at(block)) ?? block.name;
  const pluginModels: AdoptPluginModel[] = [];
  const pluginSpaces = new Map<string, string>();
  const tables = new Map<string, ResolvedTable>();
  const pluginBlocks: PrismaModelBlock[] = [];
  const names = new Map(modelBlocks.map((block) => [block, tableName(block)]));
  for (const [block, table] of names) {
    const isPublic = requirePublic(block, diagnostics);
    const space = isPublic ? plugins.spaceOf(table) : undefined;
    if (space !== undefined) {
      pluginBlocks.push(block);
      pluginSpaces.set(block.name, space);
      if (plugins.isTaken(table)) {
        pluginModels.push({ file: block.file, model: block.name, table, space });
      } else {
        diagnostics.at(block)(
          `The plugin space "${space}" replaces the table "${table}", but the database does not ` +
            'have this table. Use a database that has it, or delete the model.',
        );
      }
      continue;
    }
    if (block.fields.length > 0) tables.set(block.name, resolveTable(block, table, code));
    else diagnostics.at(block)('The model has no fields.');
  }
  reportDuplicates(
    [...names.keys()],
    (block) => names.get(block as PrismaModelBlock)!,
    'table',
    diagnostics,
  );

  // An enum that only a plugin model uses belongs to the plugin.
  const usedBy = (list: readonly PrismaModelBlock[], name: string): boolean =>
    list.some((block) => block.fields.some((field) => field.type === name));
  const enums = new Map(
    enumBlocks
      .filter(({ name }) =>
        !usedBy(pluginBlocks, name) ||
        usedBy(modelBlocks.filter((block) => tables.has(block.name)), name)
      )
      .map((block) => [block.name, resolveEnum(block, code, diagnostics)]),
  );

  const context: ColumnContext = { code, datasource: datasource.name, enums };
  const models = new Set(modelBlocks.map(({ name }) => name));
  for (const table of tables.values()) resolveFields(table, context, models, diagnostics);
  const joinTables: ResolvedTable[] = [];
  resolveRelations({
    tables,
    pluginSpaces,
    foreignKeys: datasource.foreignKeys,
    symbol: (name) => code.symbol(toCamel(name), 'Table'),
    addTable: (table) => joinTables.push(table),
  }, diagnostics);

  const allTables = [...tables.values(), ...joinTables];
  const usesCitext = allTables.some((table) =>
    table.columns.some(({ sqlType }) => sqlType === 'citext' || sqlType === 'citext[]')
  );
  return {
    schema: {
      code,
      enums: [...enums.values()],
      tables: allTables,
      extensions: [...new Set([...datasource.extensions, ...(usesCitext ? ['citext'] : [])])],
    },
    models: [...tables.values()].map(({ block, name }) => ({
      file: block!.file,
      model: block!.name,
      table: name,
    })),
    pluginModels,
    problems: diagnostics.problems,
  };
}
