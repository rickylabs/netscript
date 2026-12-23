/**
 * @module infra/database/providers/sqlite
 */

import type { DbEngineProvider } from '../../../domain/db-engine.ts';

/** SQLite provider metadata. */
export const sqliteProvider: DbEngineProvider = Object.freeze({
  engine: 'sqlite',
  displayName: 'SQLite',
  dirName: 'sqlite',
  aspireMethod: 'addConnectionString',
  supportsContainerMode: false,
  defaultImageTag: null,
});
