/**
 * @module kernel/adapters/database/adoption/drizzle/schema-emitter
 *
 * Writes the resolved application schema as Drizzle `schema.ts` and as `dto.ts`, which has Zod
 * schemas and no ORM import.
 */

import type {
  ResolvedColumn,
  ResolvedForeignKey,
  ResolvedIndex,
  ResolvedRelation,
  ResolvedSchema,
  ResolvedTable,
} from '../prisma/resolved-schema.ts';
import { literal, type SchemaCode } from './schema-code.ts';

function writeColumn(column: ResolvedColumn, table: ResolvedTable, code: SchemaCode): string {
  // A key on one column goes next to it, unless its name differs from the one PostgreSQL chooses.
  const inlineKey = hasInlineKey(table) && table.key?.columns[0] === column;
  const nullability = inlineKey ? '.primaryKey()' : column.notNull ? '.notNull()' : '';
  return `  ${column.property}: ${column.build(column.name, code)}${nullability}${column.suffix},`;
}

function hasInlineKey(table: ResolvedTable): boolean {
  return table.key?.columns.length === 1 && table.key.name === `${table.name}_pkey`;
}

function writeIndex(index: ResolvedIndex, code: SchemaCode): string {
  const parts = index.parts.map(({ column, descending, operatorClass }) =>
    `t.${column.property}${
      // PostgreSQL puts nulls first in a descending index, and Drizzle puts them last.
      descending ? '.desc().nullsFirst()' : ''}${
      operatorClass === undefined ? '' : `.op(${literal(operatorClass)})`
    }`
  ).join(', ');
  return `  ${code.pg(index.unique ? 'uniqueIndex' : 'index')}(${literal(index.name)})${
    index.method === undefined ? `.on(${parts})` : `.using(${literal(index.method)}, ${parts})`
  }${index.where === undefined ? '' : `.where(${code.sql(index.where)})`},`;
}

function writeForeignKey(key: ResolvedForeignKey, code: SchemaCode): string {
  const list = (prefix: string, columns: readonly ResolvedColumn[]): string =>
    `[${columns.map(({ property }) => `${prefix}.${property}`).join(', ')}]`;
  return [
    `  ${code.pg('foreignKey')}({`,
    `    name: ${literal(key.name)},`,
    `    columns: ${list('t', key.columns)},`,
    `    foreignColumns: ${list(key.target.symbol, key.targetColumns)},`,
    `  }).onDelete(${literal(key.onDelete)}).onUpdate(${literal(key.onUpdate)}),`,
  ].join('\n');
}

function writeTable(table: ResolvedTable, code: SchemaCode): string {
  const extras = [
    ...(table.key && !hasInlineKey(table)
      ? [
        `  ${code.pg('primaryKey')}({ name: ${literal(table.key.name)}, columns: [${
          table.key.columns.map(({ property }) => `t.${property}`).join(', ')
        }] }),`,
      ]
      : []),
    ...table.indexes.map((index) => writeIndex(index, code)),
    ...table.foreignKeys.map((key) => writeForeignKey(key, code)),
  ];
  return [
    `export const ${table.symbol} = ${code.pg('pgTable')}(${literal(table.name)}, {`,
    ...table.columns.map((column) => writeColumn(column, table, code)),
    ...(extras.length === 0 ? ['});'] : [
      // The return type lets two tables point to each other.
      `}, (t): ${code.pgType('PgTableExtraConfigValue')}[] => [`,
      ...extras,
      ']);',
    ]),
    '',
  ].join('\n');
}

function writeRelation(relation: ResolvedRelation, table: ResolvedTable): string {
  const { through } = relation;
  const side = (
    owner: ResolvedTable,
    columns: readonly ResolvedColumn[],
    join?: ResolvedColumn,
  ): string => {
    const items = columns.map(({ property }) =>
      `r.${owner.symbol}.${property}${
        through && join ? `.through(r.${through.table.symbol}.${join.property})` : ''
      }`
    );
    return items.length === 1 ? items[0] : `[${items.join(', ')}]`;
  };
  return [
    `    ${relation.property}: r.${
      relation.many ? 'many' : 'one'
    }.${relation.target.symbol}({`,
    `      from: ${side(table, relation.from, through?.from)},`,
    `      to: ${side(relation.target, relation.to, through?.to)},`,
    ...(relation.many || relation.optional ? [] : ['      optional: false,']),
    '    }),',
  ].join('\n');
}

function writeRelations(tables: readonly ResolvedTable[], code: SchemaCode): readonly string[] {
  if (!tables.some(({ relations }) => relations.length > 0)) return [];
  return [
    '/** Relations for relational queries. */',
    `export const relations = ${code.orm('defineRelations')}({`,
    ...tables.map(({ symbol }) => `  ${symbol},`),
    '}, (r) => ({',
    ...tables.filter(({ relations }) => relations.length > 0).map((table) =>
      [
        `  ${table.symbol}: {`,
        ...table.relations.map((relation) => writeRelation(relation, table)),
        '  },',
      ].join('\n')
    ),
    '}));',
    '',
  ];
}

/** Write the Drizzle schema of the application. */
export function emitDrizzleSchema(schema: ResolvedSchema): string {
  const { code, enums, tables } = schema;
  const body = [
    ...enums.map((entry) =>
      `export const ${entry.symbol} = ${code.pg('pgEnum')}(${literal(entry.name)}, ${
        literal([...entry.labels.values()])
      });\n`
    ),
    ...tables.map((table) => writeTable(table, code)),
    ...writeRelations(tables, code),
  ];
  // The body decides what the header needs.
  return [...code.header(), ...body].join('\n');
}

/** Write Zod schemas for the rows of each model. */
export function emitZodDtos(schema: ResolvedSchema): string {
  const models = schema.tables.filter(({ block }) => block !== undefined);
  return [
    '// Zod schemas for the rows of each table, without an ORM import.',
    "import { z } from 'zod';",
    '',
    ...schema.enums.map((entry) =>
      `export const ${entry.model}Schema = z.enum(${literal([...entry.labels.values()])});`
    ),
    ...(schema.enums.length === 0 ? [] : ['']),
    ...models.flatMap(({ block, columns }) => [
      `export const ${block!.name}Schema = z.strictObject({`,
      ...columns.map(({ property, zod }) => `  ${property}: ${zod},`),
      '});',
      `export type ${block!.name}Dto = z.infer<typeof ${block!.name}Schema>;`,
      '',
    ]),
  ].join('\n');
}
