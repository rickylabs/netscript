import { isTable } from 'drizzle-orm';
import { z } from 'zod';

/** A strict patch validator with Zod inference and the contract schema markers. */
export interface PatchSchema<Input, Output> {
  /** Accepted partial input, before field conversions. */
  readonly _input: Input;
  /** Parsed field values. */
  readonly _output: Output;
  /** Type markers read by Zod input and output inference. */
  readonly _zod: { readonly input: Input; readonly output: Output };
  /** Remaining writable fields. */
  readonly shape: Readonly<Record<keyof Input, unknown>>;
  /** Throw if a value is invalid or includes unknown keys. */
  parse(input: unknown): Output;
  /** Validate and return either the parsed patch or a validation error. */
  safeParse(input: unknown): { success: true; data: Output } | { success: false; error: Error };
}

/** Four schema values that can be spread into createCrudContract. */
export interface CrudSchemas<
  Id extends InstanceType<(typeof import('zod'))['ZodType']>,
  Entity extends InstanceType<(typeof import('zod'))['ZodType']>,
  Create extends InstanceType<(typeof import('zod'))['ZodObject']>,
  Omitted extends string,
> {
  /** Resource key validated separately from the patch. */
  readonly idSchema: Id;
  /** Complete result, including server-managed fields. */
  readonly entitySchema: Entity;
  /** Original writable input. */
  readonly createSchema: Create;
  /** Strict patch limited to the writable fields that survive updateOmit. */
  readonly updateSchema: PatchSchema<
    Partial<
      Pick<Create['_input'], Exclude<keyof Create['shape'], Omitted> & keyof Create['_input']>
    >,
    Partial<
      Pick<Create['_output'], Exclude<keyof Create['shape'], Omitted> & keyof Create['_output']>
    >
  >;
}

/**
 * Derive a strict patch from the supplied create allowlist for a Drizzle table.
 *
 * @param table Drizzle table for the resource.
 * @param options Supplied validators and optional additional exclusions for updates.
 * @returns The supplied schemas and a strict update validator for create fields.
 * @example
 * ```ts
 * import { integer, pgTable, text } from 'drizzle-orm/pg-core';
 * import { createSelectSchema } from 'drizzle-orm/zod';
 * import { z } from 'zod';
 * import { crudSchemas } from '@netscript/database-drizzle/dto';
 * const books = pgTable('books', { id: integer().primaryKey(), title: text().notNull() });
 * const entitySchema = createSelectSchema(books);
 * const schemas = crudSchemas(books, {
 *   entitySchema, idSchema: z.int(), createSchema: entitySchema.omit({ id: true }),
 * });
 * schemas.updateSchema.parse({ title: 'Flowers' });
 * ```
 */
export function crudSchemas<
  Id extends InstanceType<(typeof import('zod'))['ZodType']>,
  Entity extends InstanceType<(typeof import('zod'))['ZodType']>,
  Create extends InstanceType<(typeof import('zod'))['ZodObject']>,
  const Keys extends string = never,
>(
  table: InstanceType<(typeof import('drizzle-orm'))['Table']>,
  options: {
    readonly idSchema: Id;
    readonly entitySchema: Entity;
    readonly createSchema: Create;
    readonly updateOmit?: Readonly<Record<Keys, true>>;
  },
): CrudSchemas<Id, Entity, Create, Keys> {
  if (!isTable(table)) throw new TypeError('Expected a Drizzle table.');
  const { idSchema, entitySchema, createSchema, updateOmit = {} } = options;
  const mask: Record<string, true> = Object.create(null);
  for (const key of Object.getOwnPropertyNames(updateOmit)) {
    if (Reflect.get(updateOmit, key) !== true) throw new TypeError('Invalid field omission.');
    if (Object.hasOwn(createSchema.shape, key)) mask[key] = true;
  }
  const writable: z.core.$ZodShape = createSchema.omit(mask).shape;
  // Test absence before applying field defaults. A missing patch key must never set a value.
  const patch = Object.fromEntries(
    Object.entries(writable).map(([key, field]) => [key, z.undefined().or(field).optional()]),
  );
  type Update = CrudSchemas<Id, Entity, Create, Keys>['updateSchema'];
  return { idSchema, entitySchema, createSchema, updateSchema: z.strictObject(patch) as Update };
}
