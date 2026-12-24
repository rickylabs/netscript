import {
  Column,
  getColumns,
  getTableName,
  getTableSchema,
  is,
  isTable,
  isView,
  SQL,
} from 'drizzle-orm';
import { isDevelopmentRun } from '@netscript/telemetry/config';
import { createOtelDenoMeter } from '@netscript/telemetry/otel';
import { getTracer } from '@netscript/telemetry/tracer';
import type { SpaceDialect } from '../domain/space.ts';
import { createInstrumentation, type DbInstrumentation } from './instrument.ts';
import type { DbOperation } from './sanitize.ts';

/** Part of a space that names its spans. Each `DbSpaceDescriptor` has it. */
export interface ObservedSpace {
  /** Stable ID, the first part of a span name. */
  readonly id: string;
  /** Engine that reads the statements. */
  readonly dialect: SpaceDialect;
  /** Owned schema name or physical prefix. */
  readonly namespace: string;
  /** Exported tables, views and other schema values. */
  readonly schema: object;
}

/** Database target that a project observes in development. */
export interface DevelopmentTelemetryOptions {
  /** Target name from `appsettings.json`. */
  readonly target: string;
  /** Spaces of the target. Their tables name the spans. */
  readonly spaces: readonly ObservedSpace[];
  /** Set to `false` to leave the statement out of the spans. */
  readonly queryText?: boolean;
}

const COMMANDS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'OTHER'] as const;
const SYSTEMS: Readonly<Record<SpaceDialect, string>> = {
  postgres: 'postgresql',
  mysql: 'mysql',
  mssql: 'microsoft.sql_server',
  sqlite: 'sqlite',
  turso: 'sqlite',
};

/**
 * Record a span for each query while the project runs in development.
 *
 * Each span has the statement in `db.query.text`. Placeholders stay, each literal becomes `?` and
 * comments are left out. Outside development the function returns `undefined`, and the database runs
 * without telemetry.
 *
 * Call the function once for each target. Its `shutdown` sends the measurements and keeps the
 * instrumentation, so the target can connect again.
 *
 * @param options Target and spaces of one database.
 * @returns Instrumentation for the `telemetry` option of a target.
 * @example
 * ```ts
 * import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
 * import { developmentTelemetry } from '@netscript/database-drizzle/telemetry';
 *
 * function telemetry(spaces: readonly DbSpaceDescriptor[]) {
 *   return developmentTelemetry({ target: 'main', spaces });
 * }
 * ```
 */
export function developmentTelemetry(
  options: DevelopmentTelemetryOptions,
): DbInstrumentation | undefined {
  const { target, spaces, queryText } = options;
  if (!isDevelopmentRun() || !spaces.length) return undefined;

  const operations = new Map<string, DbOperation>();
  const relations = new Map<string, Set<string>>();
  function register(space: ObservedSpace, namespace: string, collection: string) {
    for (const operation of COMMANDS) {
      const name = key(space.id, operation, collection);
      operations.set(name, { name, space: space.id, namespace, collection, operation });
    }
  }
  for (const space of spaces) {
    // A statement without a known table takes the name of its space.
    register(space, space.namespace, space.id);
    for (const relation of Object.values(space.schema)) {
      if (!isTable(relation) && !isView(relation)) continue;
      const name = getTableName(relation);
      register(space, getTableSchema(relation) ?? space.namespace, name);
      const columns = new Set<string>();
      for (const column of Object.values(getColumns(relation))) {
        if (is(column, Column)) columns.add(column.name);
        else if (is(column, SQL.Aliased)) columns.add(column.fieldAlias);
      }
      relations.set(name.toLowerCase(), columns);
    }
  }

  const meter = createOtelDenoMeter();
  return {
    ...createInstrumentation({
      system: SYSTEMS[spaces[0].dialect],
      target,
      database: target,
      lookup(name) {
        const operation = operations.get(name);
        if (!operation) throw new TypeError('Unknown database operation.');
        return operation;
      },
      relations,
      meter,
      tracer: getTracer('@netscript/database-drizzle'),
      queryText,
    }),
    operation(space, command, collection) {
      const name = key(space, command, collection);
      if (operations.has(name)) return name;
      const fallback = key(space, command, space);
      return operations.has(fallback) ? fallback : undefined;
    },
    // Handles of one definition share this value, and a project can connect again after a close.
    shutdown: async () => await meter.forceFlush(),
  };
}

function key(space: string, command: string, collection: string): string {
  return `${space}/${command}/${collection}`;
}
