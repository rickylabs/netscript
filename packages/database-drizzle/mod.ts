/**
 * Declare spaces with typed Drizzle schemas and validate their dependency order.
 *
 * @example
 * ```ts
 * import { defineDbSpace, orderSpaces } from '@netscript/database-drizzle';
 * const space = defineDbSpace('catalog', { schema: {} });
 * const ordered = orderSpaces([space]);
 * ```
 * @module
 */
export { defineDbSpace, orderSpaces } from './src/define-db-space.ts';
export { classifySqlstate } from './src/application/classify-sqlstate.ts';
export { type PgExtension, pgExtension, type PgExtensionOptions } from './src/domain/extension.ts';
export {
  defineView,
  type ViewDescriptor,
  type ViewOptions,
  type ViewSource,
} from './src/domain/view.ts';
export type {
  DbSpaceDescriptor,
  SpaceDialect,
  SpaceMigration,
  SpaceOptions,
} from './src/domain/space.ts';
