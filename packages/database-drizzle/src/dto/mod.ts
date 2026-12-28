/**
 * Build server-side contracts, validate storage values and seek through ordered results.
 * Browser forms consume the emitted Zod module through their application's DTO alias.
 *
 * @example
 * ```ts
 * import { wireCodec } from '@netscript/database-drizzle/dto';
 * const price = wireCodec({ amount: { kind: 'decimal', precision: 9, scale: 2 } });
 * price.parse({ amount: '12.50' });
 * ```
 * @module
 */
export { type CrudSchemas, crudSchemas, type PatchSchema } from './crud.ts';
export { type WireCodec, wireCodec, type WireField, type WireFields } from './wire.ts';
export { type CursorOptions, type CursorPage, cursorPage } from './cursor.ts';
