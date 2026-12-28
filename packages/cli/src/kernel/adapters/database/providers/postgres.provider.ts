/**
 * @module infra/database/providers/postgres
 */

import type { DbEngineProvider } from '../../../domain/db-engine.ts';

/** PostgreSQL provider metadata. */
export const postgresProvider: DbEngineProvider = Object.freeze({
  engine: 'postgres',
  displayName: 'PostgreSQL',
  dirName: 'postgres',
  aspireMethod: 'addPostgres',
  supportsContainerMode: true,
  defaultImageTag: '18',
});
