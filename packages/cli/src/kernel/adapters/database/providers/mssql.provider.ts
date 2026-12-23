/**
 * @module infra/database/providers/mssql
 */

import type { DbEngineProvider } from '../../../domain/db-engine.ts';

/** SQL Server provider metadata. */
export const mssqlProvider: DbEngineProvider = Object.freeze({
  engine: 'mssql',
  displayName: 'SQL Server',
  dirName: 'mssql',
  aspireMethod: 'addSqlServer',
  supportsContainerMode: true,
  defaultImageTag: '2022-latest',
});
