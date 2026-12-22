/**
 * @module infra/database/providers/turso
 */

import type { DbEngineProvider } from '../../../domain/db-engine.ts';

/** Turso (libSQL) provider metadata (Drizzle-only; no Prisma provider). */
export const tursoProvider: DbEngineProvider = Object.freeze({
  engine: 'turso',
  displayName: 'Turso',
  dirName: 'turso',
  aspireMethod: 'addParameter',
  supportsContainerMode: false,
  defaultImageTag: null,
  capabilities: Object.freeze({
    hasZodGeneration: false,
    hasPrismaFormat: false,
    clientEntrypoint: 'client.server.ts',
  }),
});
