import { assert, assertEquals, assertFalse, assertThrows } from '@std/assert';
import { integer, jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod';
import { z } from 'zod';
import { createCrudContract } from '../../contracts/crud.ts';
import { crudSchemas } from '../src/dto/mod.ts';

const orders = pgSchema('orders').table('orders', {
  id: uuid().defaultRandom().notNull(),
  tenantId: uuid().notNull(),
  status: text({ enum: ['draft', 'paid', 'fulfilled', 'cancelled'] }).notNull().default('draft'),
  totalCents: integer().notNull(),
  metadata: jsonb().$type<{ source: string; tags?: string[] }>().notNull(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.id] })]);

const metadata = z.object({
  source: z.enum(['web', 'api', 'agent']),
  tags: z.array(z.string()).optional(),
});
const entitySchema = createSelectSchema(orders, { metadata });
const createSchema = createInsertSchema(orders, { metadata })
  .omit({ id: true, tenantId: true, status: true, createdAt: true });
const inputs = { entitySchema, createSchema, idSchema: z.uuid() };

Deno.test('RFC orders exclusions overlap without reintroducing protected fields', () => {
  const schemas = crudSchemas(orders, {
    ...inputs,
    updateOmit: { id: true, tenantId: true, createdAt: true },
  });
  const contract = createCrudContract({ resource: 'orders', ...schemas });
  assert(contract.update);
  assert(schemas.createSchema === createSchema && schemas.entitySchema === entitySchema);
  const update = schemas.updateSchema;
  assertEquals(Object.keys(update.shape).sort(), ['metadata', 'totalCents']);
  const patch: z.infer<typeof update> = { metadata: { source: 'agent' } };
  assertEquals(update.parse(patch), patch);
  assertEquals(update.parse({ totalCents: 0 }), { totalCents: 0 });
  for (const key of ['id', 'tenantId', 'status', 'createdAt', 'other']) {
    assertFalse(update.safeParse({ ...patch, [key]: 'forbidden' }).success);
  }
  assertFalse(update.safeParse({ metadata: { source: 'unknown' } }).success);
  assertFalse(update.safeParse({ metadata: { source: 'web', tags: [1] } }).success);
  assertFalse(update.safeParse({ totalCents: 2.5 }).success);
  assertFalse(createSchema.safeParse(patch).success);
  // @ts-expect-error The create allowlist forbids server-managed status on update.
  const protectedPatch: z.input<typeof update> = { status: 'paid' };
  assertFalse(update.safeParse(protectedPatch).success);
});

Deno.test('a mixed mask narrows both the type and runtime schema', () => {
  const { updateSchema } = crudSchemas(orders, {
    ...inputs,
    updateOmit: { id: true, metadata: true },
  });
  assertEquals(Object.keys(updateSchema.shape), ['totalCents']);
  const patch: z.input<typeof updateSchema> = { totalCents: 12 };
  assertEquals(updateSchema.parse(patch), patch);
  // @ts-expect-error Even though it is writable on create, metadata was omitted.
  const excluded: z.input<typeof updateSchema> = { metadata: { source: 'web' } };
  assertFalse(updateSchema.safeParse(excluded).success);
  // @ts-expect-error The numeric field retains its input type.
  const invalid: z.input<typeof updateSchema> = { totalCents: '123' };
  assertFalse(updateSchema.safeParse(invalid).success);
  assertEquals(Object.keys(createSchema.shape).sort(), ['metadata', 'totalCents']);
});

Deno.test('updates never apply create defaults and only own omissions count', () => {
  const create = z.strictObject({
    status: z.string().min(1).default('draft'),
    totalCents: z.int(),
  });
  const updateOmit = Object.create({ totalCents: true });
  Object.defineProperty(updateOmit, 'status', { value: true });
  const { updateSchema } = crudSchemas(orders, { ...inputs, createSchema: create });
  assertEquals(updateSchema.parse({}), {});
  assertEquals(updateSchema.parse({ totalCents: 5 }), { totalCents: 5 });
  assertFalse(updateSchema.safeParse({ status: '' }).success);
  assertEquals(
    Object.keys(
      crudSchemas(orders, { ...inputs, createSchema: create, updateOmit }).updateSchema.shape,
    ),
    ['totalCents'],
  );
  assertThrows(
    () => crudSchemas(orders, { ...inputs, updateOmit: { status: false as true } }),
    TypeError,
  );
  assertThrows(() => crudSchemas({} as typeof orders, inputs), TypeError);
});

Deno.test('patch inference separates wire inputs from transformed outputs and strips the catchall type', () => {
  const create = z.looseObject({ amount: z.string().regex(/^[0-9]+$/).transform(Number) });
  const { updateSchema } = crudSchemas(orders, { ...inputs, createSchema: create });
  const wire: z.input<typeof updateSchema> = { amount: '32' };
  const parsed: z.output<typeof updateSchema> = { amount: 32 };
  assertEquals(updateSchema.parse(wire), parsed);
  // @ts-expect-error A loose create schema must not grant additional update fields.
  const extra: z.input<typeof updateSchema> = { amount: '32', admin: true };
  assertFalse(updateSchema.safeParse(extra).success);
  // @ts-expect-error The output field is a number after parsing.
  const immutable: z.output<typeof updateSchema> = { amount: '32' };
  assertEquals(updateSchema.parse(immutable), parsed);
});
