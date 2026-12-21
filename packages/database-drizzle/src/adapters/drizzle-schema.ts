import { getTableName, getTableSchema, is, isTable, isView } from 'drizzle-orm';
import * as pg from 'drizzle-orm/pg-core';
import * as mysql from 'drizzle-orm/mysql-core';
import * as sqlite from 'drizzle-orm/sqlite-core';
import * as mssql from 'drizzle-orm/mssql-core';
import type { DbSpaceDescriptor } from '../domain/space.ts';
import type { ViewDescriptor } from '../domain/view.ts';
import type { PhysicalRelation, SchemaInspector } from '../ports/schema-inspector.ts';

type Dialect = DbSpaceDescriptor['dialect'];

function tableConfig(dialect: Dialect, table: object) {
  if (dialect === 'postgres' && is(table, pg.PgTable)) return pg.getTableConfig(table);
  if (dialect === 'mysql' && is(table, mysql.MySqlTable)) return mysql.getTableConfig(table);
  if (dialect === 'mssql' && is(table, mssql.MsSqlTable)) return mssql.getTableConfig(table);
  if ((dialect === 'sqlite' || dialect === 'turso') && is(table, sqlite.SQLiteTable)) {
    return sqlite.getTableConfig(table);
  }
  throw new TypeError('Table does not match the selected dialect.');
}

function viewConfig(dialect: Dialect, view: ViewDescriptor) {
  const { binding } = view;
  if (view.materialized) {
    if (dialect === 'postgres' && pg.isPgMaterializedView(binding)) {
      return pg.getMaterializedViewConfig(binding);
    }
    throw new TypeError('Expected a PostgreSQL materialized view.');
  }
  if (dialect === 'postgres' && pg.isPgView(binding)) {
    const config = pg.getViewConfig(binding);
    if (
      !(config.isExisting ? view.securityInvoker : config.with?.securityInvoker) ||
      view.securityInvoker === false
    ) throw new TypeError('A PostgreSQL view requires security invoker.');
    return config;
  }
  if (dialect === 'mysql' && is(binding, mysql.MySqlView)) {
    return mysql.getViewConfig(binding);
  }
  if (dialect === 'mssql' && is(binding, mssql.MsSqlView)) {
    return mssql.getViewConfig(binding);
  }
  if ((dialect === 'sqlite' || dialect === 'turso') && is(binding, sqlite.SQLiteView)) {
    return sqlite.getViewConfig(binding);
  }
  throw new TypeError('View does not match the selected dialect.');
}

export const inspectSchema: SchemaInspector = (space) => {
  const relations: PhysicalRelation[] = [];
  for (const value of Object.values(space.schema)) {
    if (isView(value) && !space.views.some((view) => view.binding === value)) {
      throw new TypeError('Register each view with its projection.');
    }
    if (!isTable(value)) continue;
    const config = tableConfig(space.dialect, value);
    const indexes: string[] = [];
    for (const index of config.indexes) {
      if (index.config.name !== undefined) indexes.push(index.config.name);
      else if (!['postgres', 'mssql'].includes(space.dialect)) {
        throw new TypeError('A prefixed index requires an explicit name.');
      }
    }
    // Drizzle keeps table constraints and inline unique columns outside config.indexes.
    for (const constraint of config.uniqueConstraints) {
      const name = constraint.getName();
      if (name !== undefined) indexes.push(name);
    }
    for (const column of config.columns) {
      if (column.isUnique && column.uniqueName !== undefined) indexes.push(column.uniqueName);
    }
    relations.push({
      name: config.name,
      schema: getTableSchema(value),
      indexes,
      references: config.foreignKeys.map((fk) => {
        const table = fk.reference().foreignTable;
        return { name: getTableName(table), schema: getTableSchema(table) };
      }),
    });
  }
  for (const view of space.views) {
    const config = viewConfig(space.dialect, view);
    if (config.isExisting !== (view.existing ?? false)) {
      throw new TypeError('View ownership does not match its binding.');
    }
    relations.push({
      name: config.name,
      schema: config.schema,
      indexes: view.materialized ? [view.materialized.uniqueIndex] : [],
      references: [],
    });
  }
  return relations;
};
