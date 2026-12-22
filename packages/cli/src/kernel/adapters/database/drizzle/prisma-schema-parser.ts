/**
 * @module kernel/adapters/database/drizzle/prisma-schema-parser
 *
 * Parses 0.0.x Prisma `schema.prisma` models and enums into PostgreSQL 18 Drizzle
 * `schema.ts`, pure-Zod `dto.ts` (zero `drizzle-orm` imports), and `snapshot.json`.
 */

import { toSnakeCase } from '@std/text';

/** Parsed Prisma enum declaration. */
export interface ParsedPrismaEnum {
  readonly name: string;
  readonly dbName: string;
  readonly values: readonly string[];
}

/** Parsed Prisma scalar field declaration. */
export interface ParsedPrismaField {
  readonly name: string;
  readonly columnName: string;
  readonly rawType: string;
  readonly isOptional: boolean;
  readonly isArray: boolean;
  readonly isId: boolean;
  readonly isUnique: boolean;
  readonly isUpdatedAt: boolean;
  readonly defaultExpr?: string;
  readonly dbPrecision?: number;
  readonly dbScale?: number;
  readonly dbVarCharLength?: number;
}

/** Parsed Prisma model declaration. */
export interface ParsedPrismaModel {
  readonly name: string;
  readonly tableName: string;
  readonly fields: readonly ParsedPrismaField[];
}

/** Complete parsed Prisma schema result. */
export interface ParsedPrismaSchema {
  readonly enums: readonly ParsedPrismaEnum[];
  readonly models: readonly ParsedPrismaModel[];
}

/** Generated Drizzle space files derived from a Prisma schema. */
export interface ConvertedPrismaSpace {
  readonly schemaTs: string;
  readonly dtoTs: string;
  readonly snapshotJson: string;
  readonly parsed: ParsedPrismaSchema;
}

const PRISMA_SCALARS = new Set([
  'String',
  'Int',
  'BigInt',
  'Float',
  'Decimal',
  'Boolean',
  'DateTime',
  'Json',
  'Bytes',
]);

/** Parse enums and models from one or more concatenated `.prisma` schema files. */
export function parsePrismaSchema(source: string): ParsedPrismaSchema {
  const enums: ParsedPrismaEnum[] = [];
  const models: ParsedPrismaModel[] = [];

  for (const m of source.matchAll(/\benum\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([^}]*)\}/gs)) {
    const name = m[1];
    const body = m[2];
    let dbName = name;
    const values: string[] = [];
    for (const rawLine of body.split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      const mapMatch = /@@map\(\s*"([^"]+)"\s*\)/.exec(line);
      if (mapMatch) {
        dbName = mapMatch[1];
        continue;
      }
      const valMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
      if (valMatch) values.push(valMatch[1]);
    }
    enums.push({ name, dbName, values });
  }

  const enumNames = new Set(enums.map((e) => e.name));

  for (const m of source.matchAll(/\bmodel\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([^}]*)\}/gs)) {
    const name = m[1];
    const body = m[2];
    let tableName = name;
    const fields: ParsedPrismaField[] = [];

    for (const rawLine of body.split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      if (line.startsWith('@@')) {
        const mapMatch = /@@map\(\s*"([^"]+)"\s*\)/.exec(line);
        if (mapMatch) tableName = mapMatch[1];
        continue;
      }
      const fieldMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)(\[\])?(\?)?(.*)$/
        .exec(line);
      if (!fieldMatch) continue;
      const [, fieldName, rawType, arrayMark, optMark, attrs] = fieldMatch;
      // Skip relation navigation properties (non-scalar, non-enum).
      if (!PRISMA_SCALARS.has(rawType) && !enumNames.has(rawType)) continue;
      if (/@relation\b/.test(attrs)) continue;

      const mapCol = /@map\(\s*"([^"]+)"\s*\)/.exec(attrs)?.[1];
      const defaultExpr = extractBalancedDefault(attrs);
      const decimalMatch = /@db\.Decimal\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(attrs);
      const varCharMatch = /@db\.VarChar\(\s*(\d+)\s*\)/.exec(attrs);

      fields.push({
        name: fieldName,
        columnName: mapCol ?? fieldName,
        rawType,
        isOptional: Boolean(optMark),
        isArray: Boolean(arrayMark),
        isId: /@id\b/.test(attrs),
        isUnique: /@unique\b/.test(attrs),
        isUpdatedAt: /@updatedAt\b/.test(attrs),
        defaultExpr,
        dbPrecision: decimalMatch ? Number(decimalMatch[1]) : undefined,
        dbScale: decimalMatch ? Number(decimalMatch[2]) : undefined,
        dbVarCharLength: varCharMatch ? Number(varCharMatch[1]) : undefined,
      });
    }

    models.push({ name, tableName, fields });
  }

  return { enums, models };
}

function extractBalancedDefault(attrs: string): string | undefined {
  const start = attrs.indexOf('@default(');
  if (start < 0) return undefined;
  let depth = 0;
  for (let i = start + '@default('.length; i < attrs.length; i++) {
    if (attrs[i] === '(') depth++;
    else if (attrs[i] === ')') {
      if (depth === 0) return attrs.slice(start + '@default('.length, i).trim();
      depth--;
    }
  }
  return undefined;
}

function toCamel(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** Convert parsed Prisma models into Drizzle PG 18 `schema.ts`, pure-Zod `dto.ts`, and `snapshot.json`. */
export function convertPrismaToDrizzleSpace(
  parsed: ParsedPrismaSchema,
  options: { readonly pgSchemaName?: string } = {},
): ConvertedPrismaSpace {
  const pgSchemaName = options.pgSchemaName ?? 'public';
  const enumMap = new Map(parsed.enums.map((e) => [e.name, e]));
  const pgImports = new Set<string>(['pgSchema']);
  const schemaLines: string[] = [];
  const dtoLines: string[] = [
    '// Emitted standalone Zod DTOs converted from Prisma schema (browser-safe, zero ORM imports).',
    "import { z } from 'zod';",
    '',
  ];
  const snapshotTables: Record<
    string,
    { columns: Record<string, { type: string; notNull: boolean }> }
  > = {};

  schemaLines.push(`export const spaceSchema = pgSchema(${JSON.stringify(pgSchemaName)});`);
  schemaLines.push('');

  for (const en of parsed.enums) {
    const varName = `${toCamel(en.name)}Enum`;
    schemaLines.push(
      `export const ${varName} = spaceSchema.enum(${JSON.stringify(en.dbName)}, ${
        JSON.stringify(en.values)
      });`,
    );
    dtoLines.push(
      `export const ${en.name}Schema = z.enum(${JSON.stringify(en.values)});`,
    );
  }
  if (parsed.enums.length > 0) {
    schemaLines.push('');
    dtoLines.push('');
  }

  for (const model of parsed.models) {
    const varName = toCamel(model.name);
    const colLines: string[] = [];
    const dtoFields: string[] = [];
    const snapCols: Record<string, { type: string; notNull: boolean }> = {};

    for (const field of model.fields) {
      const colExpr = buildDrizzleColumn(field, enumMap, pgImports);
      colLines.push(`  ${field.name}: ${colExpr.drizzle},`);
      dtoFields.push(`  ${field.name}: ${colExpr.zod},`);
      snapCols[field.columnName] = { type: colExpr.pgType, notNull: !field.isOptional };
    }

    schemaLines.push(
      `export const ${varName} = spaceSchema.table(${JSON.stringify(model.tableName)}, {`,
      ...colLines,
      '});',
      '',
    );
    dtoLines.push(
      `export const ${model.name}Schema = z.strictObject({`,
      ...dtoFields,
      '});',
      `export type ${model.name}Dto = z.infer<typeof ${model.name}Schema>;`,
      '',
    );
    snapshotTables[model.tableName] = { columns: snapCols };
  }

  const importLine = `import { ${[...pgImports].sort().join(', ')} } from 'drizzle-orm/pg-core';`;
  const schemaTs = [importLine, '', ...schemaLines].join('\n');
  const dtoTs = dtoLines.join('\n');
  const snapshotJson = JSON.stringify(
    {
      version: 1,
      dialect: 'postgresql',
      space: pgSchemaName,
      tables: snapshotTables,
    },
    null,
    2,
  ) + '\n';

  return { schemaTs, dtoTs, snapshotJson, parsed };
}

function buildDrizzleColumn(
  field: ParsedPrismaField,
  enumMap: ReadonlyMap<string, ParsedPrismaEnum>,
  pgImports: Set<string>,
): { readonly drizzle: string; readonly zod: string; readonly pgType: string } {
  const colLit = JSON.stringify(field.columnName);
  let base: string;
  let zodBase: string;
  let pgType: string;

  if (enumMap.has(field.rawType)) {
    const en = enumMap.get(field.rawType)!;
    base = `${toCamel(en.name)}Enum(${colLit})`;
    zodBase = `${en.name}Schema`;
    pgType = en.dbName;
  } else {
    switch (field.rawType) {
      case 'Int':
        if (field.defaultExpr === 'autoincrement()') {
          pgImports.add('serial');
          base = `serial(${colLit})`;
        } else {
          pgImports.add('integer');
          base = `integer(${colLit})`;
        }
        zodBase = 'z.int()';
        pgType = 'integer';
        break;
      case 'BigInt':
        pgImports.add('bigint');
        base = `bigint(${colLit}, { mode: 'bigint' })`;
        zodBase = 'z.bigint()';
        pgType = 'bigint';
        break;
      case 'Float':
        pgImports.add('doublePrecision');
        base = `doublePrecision(${colLit})`;
        zodBase = 'z.number()';
        pgType = 'double precision';
        break;
      case 'Decimal': {
        pgImports.add('numeric');
        const precision = field.dbPrecision ?? 18;
        const scale = field.dbScale ?? 4;
        base = `numeric(${colLit}, { precision: ${precision}, scale: ${scale} })`;
        const intDigits = Math.max(1, precision - scale);
        zodBase = `z.string().regex(/^-?\\d{1,${intDigits}}(?:\\.\\d{1,${scale}})?$/)`;
        pgType = `numeric(${precision},${scale})`;
        break;
      }
      case 'Boolean':
        pgImports.add('boolean');
        base = `boolean(${colLit})`;
        zodBase = 'z.boolean()';
        pgType = 'boolean';
        break;
      case 'DateTime':
        pgImports.add('timestamp');
        base = `timestamp(${colLit}, { precision: 3, withTimezone: true })`;
        zodBase = 'z.iso.datetime({ precision: 3 })';
        pgType = 'timestamp(3) with time zone';
        break;
      case 'Json':
        pgImports.add('jsonb');
        base = `jsonb(${colLit})`;
        zodBase = 'z.unknown()';
        pgType = 'jsonb';
        break;
      case 'Bytes':
        pgImports.add('text');
        base = `text(${colLit})`;
        zodBase = 'z.string()';
        pgType = 'bytea';
        break;
      default: {
        if (field.dbVarCharLength) {
          pgImports.add('varchar');
          base = `varchar(${colLit}, { length: ${field.dbVarCharLength} })`;
          pgType = `character varying(${field.dbVarCharLength})`;
        } else if (field.defaultExpr === 'cuid()') {
          pgImports.add('varchar');
          base = `varchar(${colLit}, { length: 191 })`;
          pgType = 'character varying(191)';
        } else if (field.defaultExpr === 'uuid()') {
          pgImports.add('uuid');
          base = `uuid(${colLit})`;
          pgType = 'uuid';
        } else {
          pgImports.add('text');
          base = `text(${colLit})`;
          pgType = 'text';
        }
        zodBase = field.defaultExpr === 'uuid()' ? 'z.uuid()' : 'z.string()';
        break;
      }
    }
  }

  if (field.isArray) {
    base += '.array()';
    zodBase = `z.array(${zodBase})`;
    pgType += '[]';
  }
  if (field.isId) base += '.primaryKey()';
  if (field.isUnique) base += '.unique()';
  if (!field.isOptional) base += '.notNull()';
  if (field.defaultExpr === 'now()') {
    base += '.defaultNow()';
  } else if (field.defaultExpr === 'uuid()') {
    base += '.defaultRandom()';
  } else if (field.defaultExpr === 'cuid()') {
    base += '.$defaultFn(() => crypto.randomUUID().replaceAll("-", ""))';
  } else if (field.defaultExpr === 'true' || field.defaultExpr === 'false') {
    base += `.default(${field.defaultExpr})`;
  } else if (field.defaultExpr && /^".*"$/.test(field.defaultExpr)) {
    base += `.default(${field.defaultExpr})`;
  } else if (field.defaultExpr && /^-?\d+$/.test(field.defaultExpr)) {
    base += `.default(${field.defaultExpr})`;
  }
  if (field.isUpdatedAt) {
    base += '.defaultNow().$onUpdate(() => new Date())';
  }

  if (field.isOptional) {
    zodBase += '.nullable()';
  }

  return { drizzle: base, zod: zodBase, pgType };
}

/** Convert a model name to its default PostgreSQL snake_case table name if unmapped. */
export function defaultPrismaTableName(modelName: string): string {
  return toSnakeCase(modelName);
}
