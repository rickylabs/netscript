/**
 * @module infra/database/providers/turso
 */

import type { DbEngineProvider } from '../../../domain/db-engine.ts';

/** Turso (libSQL) provider metadata. */
export const tursoProvider: DbEngineProvider = Object.freeze({
  engine: 'turso',
  displayName: 'Turso',
  dirName: 'turso',
  aspireMethod: 'addParameter',
  supportsContainerMode: false,
  defaultImageTag: null,
});
