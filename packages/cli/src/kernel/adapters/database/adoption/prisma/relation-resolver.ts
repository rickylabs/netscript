/**
 * @module kernel/adapters/database/adoption/prisma/relation-resolver
 *
 * Works out foreign keys, the join tables of implicit many-to-many relations, and the relations for
 * relational queries.
 */

import {
  constraintName,
  type ReferentialAction,
  type ResolvedColumn,
  type ResolvedTable,
} from './resolved-schema.ts';
import {
  readArguments,
  type ReportProblem,
  type SchemaDiagnostics,
  textArgument,
} from './schema-diagnostics.ts';
import type { PrismaField, PrismaModelBlock, PrismaValue } from './schema-parser.ts';

const ACTIONS: Readonly<Record<string, ReferentialAction>> = {
  Cascade: 'cascade',
  NoAction: 'no action',
  Restrict: 'restrict',
  SetDefault: 'set default',
  SetNull: 'set null',
};

/** One end of a relation. */
interface RelationEnd {
  readonly table: ResolvedTable;
  readonly block: PrismaModelBlock;
  readonly field: PrismaField;
  readonly target: string;
  readonly name?: string;
  readonly settings: ReadonlyMap<string, PrismaValue>;
  readonly report: ReportProblem;
}

/** Tables and settings that the relations need. */
export interface RelationContext {
  /** Application table by model name. */
  readonly tables: ReadonlyMap<string, ResolvedTable>;
  /** Plugin space by model name. */
  readonly pluginSpaces: ReadonlyMap<string, string>;
  /** False when Prisma emulates foreign keys, so the database has none. */
  readonly foreignKeys: boolean;
  /** Reserve the exported symbol of a join table. */
  readonly symbol: (name: string) => string;
  /** Add a join table to the schema. */
  readonly addTable: (table: ResolvedTable) => void;
}

function readEnds(context: RelationContext, diagnostics: SchemaDiagnostics): RelationEnd[] {
  const ends: RelationEnd[] = [];
  for (const table of context.tables.values()) {
    const block = table.block;
    if (!block) continue;
    for (const field of block.fields) {
      if (field.unsupported !== undefined) continue;
      const report = diagnostics.at(block, field);
      if (context.pluginSpaces.has(field.type)) {
        report(
          `The model ${field.type} moves to the plugin space ${
            context.pluginSpaces.get(field.type)
          }. Remove this relation and keep its column.`,
        );
        continue;
      }
      if (!context.tables.has(field.type)) continue;
      const attribute = field.attributes.find(({ name }) => name === 'relation');
      const settings = attribute
        ? readArguments(
          attribute,
          ['name', 'fields', 'references', 'onDelete', 'onUpdate', 'map'],
          report,
        )
        : new Map<string, PrismaValue>();
      const name = textArgument(settings, 'name', report);
      ends.push({
        table,
        block,
        field,
        target: field.type,
        ...(name === undefined ? {} : { name }),
        settings,
        report,
      });
    }
  }
  return ends;
}

/** Find the other end of a relation. Prisma requires exactly one. */
function oppositeOf(end: RelationEnd, ends: readonly RelationEnd[]): RelationEnd | undefined {
  const matches = ends.filter((other) =>
    other !== end && other.block.name === end.target && other.target === end.block.name &&
    other.name === end.name
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function readColumns(
  value: PrismaValue | undefined,
  table: ResolvedTable,
  end: RelationEnd,
): readonly ResolvedColumn[] | undefined {
  if (value?.kind !== 'list' || value.items.length === 0) {
    end.report('The relation needs `fields` and `references`.');
    return undefined;
  }
  const columns: ResolvedColumn[] = [];
  for (const item of value.items) {
    const name = item.kind === 'name' ? item.text : undefined;
    const column = table.columns.find(({ property }) => property === name);
    if (!column) {
      end.report(`The relation names an unknown field of ${table.block?.name ?? table.name}.`);
      return undefined;
    }
    columns.push(column);
  }
  return columns;
}

function readAction(
  end: RelationEnd,
  name: 'onDelete' | 'onUpdate',
  fallback: ReferentialAction,
): ReferentialAction {
  const value = end.settings.get(name);
  if (value === undefined) return fallback;
  const action = value.kind === 'name' ? ACTIONS[value.text] : undefined;
  if (action === undefined) end.report(`The value of ${name} is not supported.`);
  return action ?? fallback;
}

/** Add the relation that holds the foreign key, and the relation that points back. */
function addForeignKey(end: RelationEnd, opposite: RelationEnd, context: RelationContext): void {
  const target = context.tables.get(end.target)!;
  const columns = readColumns(end.settings.get('fields'), end.table, end);
  const targetColumns = readColumns(end.settings.get('references'), target, end);
  if (!columns || !targetColumns) return;
  if (columns.length !== targetColumns.length) {
    end.report('`fields` and `references` have different lengths.');
    return;
  }
  const required = columns.some((column) => column.notNull);
  if (context.foreignKeys) {
    end.table.foreignKeys.push({
      name: textArgument(end.settings, 'map', end.report) ??
        constraintName(end.table.name, columns.map(({ name }) => name), 'fkey'),
      columns,
      target,
      targetColumns,
      onDelete: readAction(end, 'onDelete', required ? 'restrict' : 'set null'),
      onUpdate: readAction(end, 'onUpdate', 'cascade'),
    });
  }
  end.table.relations.push({
    property: end.field.name,
    many: false,
    optional: end.field.arity !== 'required',
    target,
    from: columns,
    to: targetColumns,
  });
  target.relations.push({
    property: opposite.field.name,
    many: opposite.field.arity === 'list',
    optional: opposite.field.arity !== 'required',
    target: end.table,
    from: targetColumns,
    to: columns,
  });
}

/** Column of a join table. It has the type of the key that it points to. */
function joinColumn(name: 'A' | 'B', key: ResolvedColumn): ResolvedColumn {
  return {
    property: name.toLowerCase(),
    name,
    sqlType: key.sqlType,
    build: key.buildReference,
    buildReference: key.buildReference,
    notNull: true,
    suffix: '',
    zod: key.zod,
  };
}

/** Add the join table that Prisma creates for two lists without `fields`. */
function addJoinTable(a: RelationEnd, b: RelationEnd, context: RelationContext): void {
  const [keyA, keyB] = [a.table.key?.columns, b.table.key?.columns];
  if (keyA?.length !== 1 || keyB?.length !== 1) {
    a.report('An implicit many-to-many relation needs models with one `@id` field.');
    return;
  }
  const name = `_${a.name ?? `${a.block.name}To${b.block.name}`}`;
  const [columnA, columnB] = [joinColumn('A', keyA[0]), joinColumn('B', keyB[0])];
  const foreignKey = (column: ResolvedColumn, end: RelationEnd) => ({
    name: constraintName(name, [column.name], 'fkey'),
    columns: [column],
    target: end.table,
    targetColumns: end.table.key!.columns,
    onDelete: 'cascade',
    onUpdate: 'cascade',
  } as const);
  const table: ResolvedTable = {
    name,
    symbol: context.symbol(name.slice(1)),
    columns: [columnA, columnB],
    key: { name: constraintName(name, ['AB'], 'pkey'), columns: [columnA, columnB] },
    indexes: [{
      name: `${name}_B_index`,
      unique: false,
      parts: [{ column: columnB, descending: false }],
    }],
    foreignKeys: context.foreignKeys ? [foreignKey(columnA, a), foreignKey(columnB, b)] : [],
    relations: [],
  };
  context.addTable(table);
  const relate = (
    end: RelationEnd,
    from: ResolvedColumn,
    other: RelationEnd,
    to: ResolvedColumn,
  ): void => {
    end.table.relations.push({
      property: end.field.name,
      many: true,
      optional: false,
      target: other.table,
      from: end.table.key!.columns,
      to: other.table.key!.columns,
      through: { table, from, to },
    });
  };
  relate(a, columnA, b, columnB);
  relate(b, columnB, a, columnA);
}

/** Add every relation of the schema to its tables. */
export function resolveRelations(context: RelationContext, diagnostics: SchemaDiagnostics): void {
  const ends = readEnds(context, diagnostics);
  const order = ({ block, field }: RelationEnd): string => `${block.name}\0${field.name}`;
  for (const end of ends) {
    const opposite = oppositeOf(end, ends);
    if (!opposite) {
      end.report(`The relation to ${end.target} needs exactly one field that points back.`);
      continue;
    }
    if (end.settings.has('fields')) {
      if (opposite.settings.has('fields')) end.report('Both ends of the relation have `fields`.');
      else addForeignKey(end, opposite, context);
    } else if (!opposite.settings.has('fields')) {
      if (end.field.arity !== 'list' || opposite.field.arity !== 'list') {
        end.report('The relation needs `fields` and `references` at one end.');
      } else if (order(end) < order(opposite)) {
        // Column A belongs to the end whose model, then field, comes first in the alphabet.
        addJoinTable(end, opposite, context);
      }
    }
  }
}
