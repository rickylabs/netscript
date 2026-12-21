/**
 * Stage Drizzle Kit operations, normalize pulled modules and emit typed plugin files.
 *
 * @example
 * ```ts
 * import { emitSpace } from '@netscript/database-drizzle/control-plane';
 * const files = await emitSpace({
 *   id: 'orders', entities: { Order: { id: { kind: 'uuid' } } }, migrations: [],
 * });
 * ```
 * @module
 */
export { runKit } from './run-kit.ts';
export type { KitDecision, KitRequest, KitResult, StagedFiles } from '../ports/kit-runner.ts';
export { normalizePull } from './pull.ts';
export { emitDto } from './emit-dto.ts';
export type { WireField, WireFields } from '../dto/wire.ts';
export { emitSpace, type GeneratedSpace, type SpaceEmission, verifyEmission } from './emit.ts';
