/**
 * Drizzle query-builder predicate helpers for SQL Server Better Auth adapters.
 *
 * @module
 */

import {
  and,
  type Column,
  eq,
  gt,
  gte,
  inArray,
  is,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { Column as DrizzleColumn } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import type { CleanedWhere, JoinConfig } from 'better-auth/adapters';

/** Structural Drizzle MSSQL table map resolved from space schema exports. */
export type DrizzleTableRecord = Readonly<Record<string, unknown>>;

/** Structural Drizzle MSSQL select chain yielded by `db.select(...)`. */
export interface MssqlSelectChain extends PromiseLike<Record<string, unknown>[]> {
  where(clause: SQL | undefined): MssqlSelectChain;
  orderBy(...cols: unknown[]): MssqlSelectChain;
  offset(count: number): { fetch(count: number): Promise<Record<string, unknown>[]> };
}

/** Structural Drizzle MSSQL query-builder surface yielded by `space.execute(...)`. */
export interface MssqlDrizzleQueryRunner {
  select(fields?: Record<string, Column | SQL>): {
    from(table: unknown): MssqlSelectChain;
    top(count: number): { from(table: unknown): MssqlSelectChain };
  };
  insert(table: unknown): {
    output(): {
      values(val: Record<string, unknown>): Promise<Record<string, unknown>[]>;
    };
  };
  update(table: unknown): {
    set(val: Record<string, unknown>): {
      output(): {
        where(clause: SQL | undefined): Promise<Record<string, unknown>[]>;
      };
      where(clause: SQL | undefined): {
        execute(): Promise<unknown>;
      };
    };
  };
  delete(table: unknown): {
    output(): {
      where(clause: SQL | undefined): Promise<Record<string, unknown>[]>;
    };
    where(clause: SQL | undefined): {
      execute(): Promise<unknown>;
    };
  };
  transaction<T>(fn: (tx: MssqlDrizzleQueryRunner) => Promise<T>): Promise<T>;
}

/** Runtime guard verifying a Drizzle MSSQL query runner surface. */
export function isMssqlQueryRunner(value: unknown): value is MssqlDrizzleQueryRunner {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'select') === 'function' &&
    typeof Reflect.get(value, 'insert') === 'function' &&
    typeof Reflect.get(value, 'update') === 'function' &&
    typeof Reflect.get(value, 'delete') === 'function' &&
    typeof Reflect.get(value, 'transaction') === 'function';
}

/** Runtime guard narrowing an unknown value to a non-null record object. */
export function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Runtime guard narrowing an optional record row to a Better Auth model shape. */
export function isTypedRow<T>(
  value: Record<string, unknown> | undefined,
): value is Record<string, unknown> & T {
  return value !== undefined && typeof value === 'object' && value !== null;
}

/** Runtime guard narrowing a record row array to a Better Auth model array. */
export function isTypedRowList<T>(
  value: Record<string, unknown>[],
): value is (Record<string, unknown> & T)[] {
  return Array.isArray(value);
}

function isTableRecord(value: unknown): value is DrizzleTableRecord {
  return typeof value === 'object' && value !== null;
}

/** Resolve a Better Auth logical model name to its Drizzle table definition. */
export function resolveMssqlTable(
  schema: Readonly<Record<string, unknown>>,
  model: string,
  modelKey?: string,
  usePlural?: boolean,
): DrizzleTableRecord {
  const candidates = [
    model,
    ...(usePlural ? [`${model}s`] : []),
    ...(modelKey ? [modelKey, ...(usePlural ? [`${modelKey}s`] : [])] : []),
  ];
  for (const name of candidates) {
    const candidate = schema[name];
    if (isTableRecord(candidate)) {
      return candidate;
    }
  }
  throw new DbError('db.capability.unsupported', { space: model });
}

/** Resolve a Better Auth field name on a Drizzle table to its typed `Column`. */
export function resolveMssqlColumn(
  table: DrizzleTableRecord,
  fieldName: string,
  fallbackField?: string,
): Column {
  const direct = table[fieldName];
  if (is(direct, DrizzleColumn)) return direct;
  if (fallbackField !== undefined) {
    const fallback = table[fallbackField];
    if (is(fallback, DrizzleColumn)) return fallback;
  }
  throw new DbError('db.capability.unsupported', { space: fieldName });
}

/** Return the first Drizzle column declared on a table (fallback ORDER BY for SQL Server OFFSET). */
export function firstMssqlColumn(table: DrizzleTableRecord): Column {
  if (is(table.id, DrizzleColumn)) return table.id;
  for (const val of Object.values(table)) {
    if (is(val, DrizzleColumn)) return val;
  }
  throw new DbError('db.capability.unsupported');
}

function escapeMssqlLike(raw: string): string {
  return raw
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_')
    .replaceAll('[', '\\[');
}

function singleCondition(col: Column, clause: CleanedWhere): SQL {
  const op = clause.operator ?? 'eq';
  const val = clause.value;
  const insensitive = clause.mode === 'insensitive' && typeof val === 'string';

  switch (op) {
    case 'eq':
      if (val === null) return isNull(col);
      return insensitive ? sql`LOWER(${col}) = LOWER(${val})` : eq(col, val);
    case 'ne':
      if (val === null) return isNotNull(col);
      return insensitive ? sql`LOWER(${col}) <> LOWER(${val})` : ne(col, val);
    case 'lt':
      return lt(col, val);
    case 'lte':
      return lte(col, val);
    case 'gt':
      return gt(col, val);
    case 'gte':
      return gte(col, val);
    case 'in': {
      const list = Array.isArray(val) ? val : [val];
      if (list.length === 0) return sql`1 = 0`;
      if (clause.mode === 'insensitive' && list.every((item) => typeof item === 'string')) {
        const lowered = list.map((item) => item.toLowerCase());
        return sql`LOWER(${col}) IN (${sql.join(lowered.map((v) => sql`${v}`), sql`, `)})`;
      }
      return inArray(col, list);
    }
    case 'not_in': {
      const list = Array.isArray(val) ? val : [val];
      if (list.length === 0) return sql`1 = 1`;
      if (clause.mode === 'insensitive' && list.every((item) => typeof item === 'string')) {
        const lowered = list.map((item) => item.toLowerCase());
        return sql`LOWER(${col}) NOT IN (${sql.join(lowered.map((v) => sql`${v}`), sql`, `)})`;
      }
      return notInArray(col, list);
    }
    case 'contains': {
      const pat = `%${escapeMssqlLike(String(val))}%`;
      return insensitive
        ? sql`LOWER(${col}) LIKE LOWER(${pat}) ESCAPE '\\'`
        : sql`${col} LIKE ${pat} ESCAPE '\\'`;
    }
    case 'starts_with': {
      const pat = `${escapeMssqlLike(String(val))}%`;
      return insensitive
        ? sql`LOWER(${col}) LIKE LOWER(${pat}) ESCAPE '\\'`
        : sql`${col} LIKE ${pat} ESCAPE '\\'`;
    }
    case 'ends_with': {
      const pat = `%${escapeMssqlLike(String(val))}`;
      return insensitive
        ? sql`LOWER(${col}) LIKE LOWER(${pat}) ESCAPE '\\'`
        : sql`${col} LIKE ${pat} ESCAPE '\\'`;
    }
    default:
      return eq(col, val);
  }
}

/** Convert Better Auth `CleanedWhere[]` clauses into a composite Drizzle SQL predicate. */
export function buildMssqlWhere(
  table: DrizzleTableRecord,
  where: readonly CleanedWhere[] | undefined,
  resolveField: (field: string) => string,
): SQL | undefined {
  if (!where || where.length === 0) return undefined;
  const andParts: SQL[] = [];
  const orParts: SQL[] = [];

  for (const clause of where) {
    const col = resolveMssqlColumn(table, resolveField(clause.field), clause.field);
    const expr = singleCondition(col, clause);
    if (clause.connector === 'OR') {
      orParts.push(expr);
    } else {
      andParts.push(expr);
    }
  }

  if (andParts.length > 0 && orParts.length > 0) {
    return or(and(...andParts), ...orParts);
  }
  if (orParts.length > 0) {
    return orParts.length === 1 ? orParts[0] : or(...orParts);
  }
  return andParts.length === 1 ? andParts[0] : and(...andParts);
}

/** Pick requested selection columns onto a Drizzle `select({...})` map, or undefined for all columns. */
export function buildMssqlSelectMap(
  table: DrizzleTableRecord,
  select: readonly string[] | undefined,
  resolveField: (field: string) => string,
): Record<string, Column> | undefined {
  if (!select || select.length === 0) return undefined;
  const map: Record<string, Column> = {};
  for (const field of select) {
    const resolved = resolveField(field);
    map[resolved] = resolveMssqlColumn(table, resolved, field);
  }
  return map;
}

/** Map an input object keyed by Better Auth field names onto Drizzle table property keys. */
export function mapFieldsToTable(
  table: DrizzleTableRecord,
  data: Readonly<Record<string, unknown>>,
  resolveField: (field: string) => string,
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data)) {
    if (val === undefined) continue;
    const resolved = resolveField(key);
    if (is(table[resolved], DrizzleColumn)) {
      mapped[resolved] = val;
    } else if (is(table[key], DrizzleColumn)) {
      mapped[key] = val;
    }
  }
  return mapped;
}

/** Derive affected row count from a Drizzle `node-mssql` query result. */
export function readMssqlAffectedRows(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === 'object') {
    const rowsAffected = Reflect.get(result, 'rowsAffected');
    if (Array.isArray(rowsAffected)) {
      return rowsAffected.reduce(
        (sum: number, n: unknown) => sum + (typeof n === 'number' ? n : 0),
        0,
      );
    }
    if (typeof rowsAffected === 'number') return rowsAffected;
  }
  return 0;
}

/** Hydrate Better Auth `join` relations onto base rows via batched `IN (...)` lookups. */
export async function hydrateMssqlJoins(
  selectWhereIn: (table: DrizzleTableRecord, col: Column, keys: (string | number)[]) => PromiseLike<
    Record<string, unknown>[]
  >,
  mergedSchema: Readonly<Record<string, unknown>>,
  rows: Record<string, unknown>[],
  join: JoinConfig | undefined,
  getFieldName: (input: { model: string; field: string }) => string,
  usePlural?: boolean,
): Promise<Record<string, unknown>[]> {
  if (!join || rows.length === 0) return rows;
  const entries = Object.entries(join);
  if (entries.length === 0) return rows;

  const enriched = rows.map((row) => ({ ...row }));
  for (const [joinModel, config] of entries) {
    const targetTable = resolveMssqlTable(
      mergedSchema,
      joinModel,
      config.modelKey,
      usePlural,
    );
    const fromKey = config.on.from;
    const toField = getFieldName({
      model: config.modelKey ?? joinModel,
      field: config.on.to,
    });
    const toCol = resolveMssqlColumn(targetTable, toField, config.on.to);
    const keys = Array.from(
      new Set(
        enriched
          .map((r) => r[fromKey])
          .filter((v): v is string | number => v !== null && v !== undefined),
      ),
    );
    const relatedRows = keys.length > 0 ? await selectWhereIn(targetTable, toCol, keys) : [];

    const byKey = new Map<unknown, Record<string, unknown>[]>();
    for (const rel of relatedRows) {
      const k = rel[toField] ?? rel[config.on.to];
      const bucket = byKey.get(k);
      if (bucket) bucket.push(rel);
      else byKey.set(k, [rel]);
    }

    const relation = config.relation ?? 'one-to-many';
    const limit = config.limit ?? 100;
    for (const row of enriched) {
      const matches = byKey.get(row[fromKey]) ?? [];
      row[joinModel] = relation === 'one-to-one' ? (matches[0] ?? null) : matches.slice(0, limit);
    }
  }
  return enriched;
}
