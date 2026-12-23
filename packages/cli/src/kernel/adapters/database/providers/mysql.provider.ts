/**
 * @module infra/database/providers/mysql
 */

import type { DbEngineProvider } from '../../../domain/db-engine.ts';

/** MySQL provider metadata. */
export const mysqlProvider: DbEngineProvider = Object.freeze({
  engine: 'mysql',
  displayName: 'MySQL',
  dirName: 'mysql',
  aspireMethod: 'addMySql',
  supportsContainerMode: true,
  defaultImageTag: '8.4',
});
