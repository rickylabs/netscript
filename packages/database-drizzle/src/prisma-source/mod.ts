/**
 * Read the `.prisma` files that `netscript db adopt` converts and removes.
 *
 * The Prisma config file is parsed and never runs. What only the running file knows is a problem in
 * the result, so that a caller can stop before it changes something.
 *
 * @example
 * ```ts
 * import { readPrismaSource } from '@netscript/database-drizzle/prisma-source';
 * const { files, problems } = await readPrismaSource('.', 'database/postgres');
 * ```
 * @module
 */
export { describePrismaCleanup, PRISMA_CLEANUP_FILE } from './cleanup.ts';
export {
  describePlaceProblem,
  type PrismaCleanup,
  type PrismaSource,
  type PrismaSourceFile,
  type PrismaSourceProblem,
  readPrismaSource,
} from './source.ts';
