/**
 * @module kernel/adapters/database/adoption/prisma/index-resolver
 *
 * Works out the primary key and the indexes of a table. Prisma Migrate creates a unique index, not a
 * unique constraint, for `@unique` and `@@unique`.
 */

import {
  constraintName,
  type ResolvedColumn,
  type ResolvedIndex,
  type ResolvedTable,
} from './resolved-schema.ts';
import { quoteIdentifier, sqlLiteral } from '../drizzle/schema-code.ts';
import { readArguments, type ReportProblem, textArgument } from './schema-diagnostics.ts';
import type { PrismaAttribute, PrismaModelBlock, PrismaValue } from './schema-parser.ts';

type IndexPart = ResolvedIndex['parts'][number];

const METHODS: Readonly<Record<string, string>> = {
  BTree: 'btree',
  Hash: 'hash',
  Gist: 'gist',
  Gin: 'gin',
  SpGist: 'spgist',
  Brin: 'brin',
};

/** PostgreSQL name of an operator class, as in `TimestampTzMinMaxOps` to `timestamptz_minmax_ops`. */
function operatorClass(value: PrismaValue): string | undefined {
  if (value.kind === 'call' && value.text === 'raw') {
    const [argument, ...rest] = value.args;
    return rest.length === 0 && argument?.value.kind === 'string' ? argument.value.text : undefined;
  }
  if (value.kind !== 'name' || !value.text.endsWith('Ops')) return undefined;
  const words = value.text
    .replace(/MinMax/g, 'Minmax')
    .replace(/^(Timestamp|Time)Tz/, '$1tz')
    .replace(/^VarBit/, 'Varbit');
  return words.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

function isDescending(value: PrismaValue | undefined, report: ReportProblem): boolean {
  if (value === undefined) return false;
  if (value.kind === 'name' && (value.text === 'Asc' || value.text === 'Desc')) {
    return value.text === 'Desc';
  }
  report('The sort order of an index must be Asc or Desc.');
  return false;
}

function resolvePart(
  value: PrismaValue,
  columns: ReadonlyMap<string, ResolvedColumn>,
  attribute: PrismaAttribute,
  report: ReportProblem,
): IndexPart | undefined {
  if (value.kind !== 'name' && value.kind !== 'call') {
    report(`@@${attribute.name} needs a list of fields.`, attribute.line);
    return undefined;
  }
  const column = columns.get(value.text);
  if (!column) {
    report(`@@${attribute.name} names the unknown field "${value.text}".`, attribute.line);
    return undefined;
  }
  const settings = value.kind === 'call'
    ? readArguments({ ...value, name: value.text, line: attribute.line }, ['sort', 'ops'], report)
    : new Map<string, PrismaValue>();
  const ops = settings.get('ops');
  const name = ops === undefined ? undefined : operatorClass(ops);
  if (ops !== undefined && name === undefined) {
    report('The operator class of an index is not supported.', attribute.line);
    return undefined;
  }
  return {
    column,
    descending: isDescending(settings.get('sort'), report),
    ...(name === undefined ? {} : { operatorClass: name }),
  };
}

function resolveParts(
  value: PrismaValue | undefined,
  columns: ReadonlyMap<string, ResolvedColumn>,
  attribute: PrismaAttribute,
  report: ReportProblem,
): readonly IndexPart[] | undefined {
  if (value?.kind !== 'list' || value.items.length === 0) {
    report(`@@${attribute.name} needs a list of fields.`, attribute.line);
    return undefined;
  }
  const parts = value.items.map((item) => resolvePart(item, columns, attribute, report));
  return parts.every((part) => part !== undefined) ? parts : undefined;
}

/** Write one condition of `where: { ... }` as Prisma Migrate does. */
function condition(column: ResolvedColumn, value: PrismaValue): string | undefined {
  const name = quoteIdentifier(column.name);
  const constant = (entry: PrismaValue): string | undefined => {
    if (entry.kind === 'string') return sqlLiteral(entry.text);
    if (entry.kind === 'number') return entry.text;
    return entry.kind === 'name' && /^(?:true|false)$/.test(entry.text) ? entry.text : undefined;
  };
  const isNull = (entry: PrismaValue): boolean => entry.kind === 'name' && entry.text === 'null';
  if (isNull(value)) return `${name} IS NULL`;
  if (value.kind === 'object') {
    const [entry, ...rest] = value.entries;
    if (rest.length > 0 || entry?.[0] !== 'not') return undefined;
    if (isNull(entry[1])) return `${name} IS NOT NULL`;
    const text = constant(entry[1]);
    return text === undefined ? undefined : `${name} != ${text}`;
  }
  const text = constant(value);
  return text === undefined ? undefined : `${name} = ${text}`;
}

function resolveWhere(
  value: PrismaValue,
  columns: ReadonlyMap<string, ResolvedColumn>,
): string | undefined {
  if (value.kind === 'call' && value.text === 'raw') {
    const [argument, ...rest] = value.args;
    return rest.length === 0 && argument?.value.kind === 'string' ? argument.value.text : undefined;
  }
  if (value.kind !== 'object' || value.entries.length === 0) return undefined;
  const conditions = value.entries.map(([field, entry]) => {
    const column = columns.get(field);
    return column && condition(column, entry);
  });
  return conditions.every((text) => text !== undefined) ? conditions.join(' AND ') : undefined;
}

function resolveIndex(
  table: ResolvedTable,
  attribute: PrismaAttribute,
  parts: readonly IndexPart[] | undefined,
  settings: ReadonlyMap<string, PrismaValue>,
  columns: ReadonlyMap<string, ResolvedColumn>,
  report: ReportProblem,
): void {
  const unique = attribute.name === 'unique';
  const type = settings.get('type');
  const method = type?.kind === 'name' ? METHODS[type.text] : undefined;
  if (type !== undefined && method === undefined) {
    report('The type of the index is not supported.', attribute.line);
  }
  const filter = settings.get('where');
  const where = filter === undefined ? undefined : resolveWhere(filter, columns);
  if (filter !== undefined && where === undefined) {
    report('The `where` of the index is not supported.', attribute.line);
  }
  if (!parts) return;
  table.indexes.push({
    name: textArgument(settings, 'map', report) ??
      constraintName(
        table.name,
        parts.map(({ column }) => column.name),
        unique ? 'key' : 'idx',
      ),
    unique,
    parts,
    ...(method === undefined || method === 'btree' ? {} : { method }),
    ...(where === undefined ? {} : { where }),
  });
}

/** Names of the fields in the primary key of a model. */
export function primaryKeyFields(block: PrismaModelBlock): ReadonlySet<string> {
  const compound = block.attributes.find((attribute) => attribute.name === 'id');
  const list = compound?.args.find(({ name = 'fields' }) => name === 'fields')?.value;
  if (list?.kind === 'list') {
    return new Set(list.items.flatMap((item) => 'text' in item ? [item.text] : []));
  }
  return new Set(
    block.fields
      .filter((field) => field.attributes.some((attribute) => attribute.name === 'id'))
      .map((field) => field.name),
  );
}

/** Add the primary key and all indexes of a model to its table. */
export function resolveIndexes(
  block: PrismaModelBlock,
  table: ResolvedTable,
  at: (field?: PrismaModelBlock['fields'][number]) => ReportProblem,
): void {
  const columns = new Map(table.columns.map((column) => [column.property, column]));
  const setKey = (keyColumns: readonly ResolvedColumn[], name: string | undefined): void => {
    table.key = { name: name ?? constraintName(table.name, [], 'pkey'), columns: keyColumns };
  };

  for (const field of block.fields) {
    const report = at(field);
    const column = columns.get(field.name);
    if (!column) continue;
    for (const attribute of field.attributes) {
      if (attribute.name === 'id') {
        const settings = readArguments(attribute, ['map'], report);
        setKey([column], textArgument(settings, 'map', report));
      } else if (attribute.name === 'unique') {
        const settings = readArguments(attribute, ['map', 'sort', 'ops', 'where'], report);
        const ops = settings.get('ops');
        const part = resolvePart(
          {
            kind: 'call',
            text: field.name,
            args: [
              ...(settings.has('sort') ? [{ name: 'sort', value: settings.get('sort')! }] : []),
              ...(ops ? [{ name: 'ops', value: ops }] : []),
            ],
          },
          columns,
          attribute,
          report,
        );
        resolveIndex(table, attribute, part && [part], settings, columns, report);
      }
    }
  }

  const report = at();
  for (const attribute of block.attributes) {
    if (attribute.name === 'id') {
      // The `name` of a compound key is only used by Prisma Client.
      const settings = readArguments(attribute, ['fields', 'map', 'name'], report);
      const parts = resolveParts(settings.get('fields'), columns, attribute, report);
      if (parts?.some((part) => part.descending || part.operatorClass)) {
        report('A primary key cannot have a sort order or an operator class.', attribute.line);
      }
      if (parts) {
        setKey(parts.map((part) => part.column), textArgument(settings, 'map', report));
      }
    } else if (attribute.name === 'unique' || attribute.name === 'index') {
      const known = attribute.name === 'unique'
        ? ['fields', 'map', 'name', 'where']
        : ['fields', 'map', 'type', 'where'];
      const settings = readArguments(attribute, known, report);
      const parts = resolveParts(settings.get('fields'), columns, attribute, report);
      resolveIndex(table, attribute, parts, settings, columns, report);
    } else if (!['ignore', 'map', 'schema'].includes(attribute.name)) {
      report(`The attribute @@${attribute.name} is not supported.`, attribute.line);
    }
  }
}
