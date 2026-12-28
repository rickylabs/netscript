/** Conversion of Prisma schema text into a Drizzle schema, without a database. */
import { assertEquals, assertStringIncludes } from '@std/assert';
import { emitDrizzleSchema } from '../../src/kernel/adapters/database/adoption/drizzle/schema-emitter.ts';
import {
  type PrismaSchemaResolution,
  resolvePrismaSchema,
} from '../../src/kernel/adapters/database/adoption/prisma/schema-resolver.ts';
import { pluginSpaceOf } from '../../src/kernel/adapters/database/adoption/workspace/app-schema-draft.ts';

const DATASOURCE = 'datasource db {\n  provider = "postgresql"\n}\n';

function resolveText(text: string, taken = true): PrismaSchemaResolution {
  return resolvePrismaSchema(
    [{ file: 'schema/app.prisma', content: DATASOURCE + text }],
    { spaceOf: pluginSpaceOf, isTaken: () => taken },
  );
}

function convert(text: string): string {
  const { problems, schema } = resolveText(text);
  assertEquals(problems, []);
  return emitDrizzleSchema(schema);
}

Deno.test('a converted field keeps its type, length and default', () => {
  const cases: readonly (readonly [field: string, column: string])[] = [
    ['String', 'text("v").notNull()'],
    ['String?', 'text("v")'],
    ['String @db.Uuid', 'uuid("v").notNull()'],
    ['String @db.Char(2)', 'char("v", { length: 2 }).notNull()'],
    ['String @db.VarChar(20)', 'varchar("v", { length: 20 }).notNull()'],
    ['String @db.Citext', 'citext("v").notNull()'],
    ['String @default("it\'s")', `text("v").notNull().default("it's")`],
    ['String @default(uuid())', 'text("v").notNull().$defaultFn(() => crypto.randomUUID())'],
    [
      'String @default(dbgenerated("gen_random_uuid()")) @db.Uuid',
      'uuid("v").notNull().default(sql`gen_random_uuid()`)',
    ],
    ['Int @default(3)', 'integer("v").notNull().default(3)'],
    ['Int @default(autoincrement())', 'serial("v").notNull()'],
    ['BigInt @default(0)', `bigint("v", { mode: 'bigint' }).notNull().default(0n)`],
    // This number is larger than what a JavaScript number can hold.
    [
      'BigInt @default(-9007199254740993)',
      `bigint("v", { mode: 'bigint' }).notNull().default(-9007199254740993n)`,
    ],
    ['Float @default(1.5)', 'doublePrecision("v").notNull().default(1.5)'],
    [
      'Decimal @default(1.50) @db.Decimal(10, 2)',
      'numeric("v", { precision: 10, scale: 2 }).notNull().default(sql`1.50`)',
    ],
    ['Boolean @default(true)', 'boolean("v").notNull().default(true)'],
    [
      'DateTime @default(now()) @db.Timestamptz(3)',
      'timestamp("v", { precision: 3, withTimezone: true }).notNull()' +
      '.default(sql`CURRENT_TIMESTAMP`)',
    ],
    [
      'DateTime @updatedAt',
      'timestamp("v", { precision: 3 }).notNull().$onUpdate(() => new Date())',
    ],
    ['Json @default("{\\"a\\":1}")', `jsonb("v").notNull().default(sql\`'{"a":1}'\`)`],
    ['Bytes @default("aGk=")', 'bytea("v").notNull().default(sql`\'\\\\x6869\'`)'],
    ['String[] @default(["a"])', `text("v").array().default(sql\`ARRAY['a']::text[]\`)`],
    ['Unsupported("tsvector")?', 'tsvector("v")'],
  ];
  const lines = cases.map(([field]) =>
    convert(`model T {\n  id Int @id\n  v ${field}\n}`).split('\n')
      .find((line) => line.startsWith('  v: '))?.slice('  v: '.length, -1)
  );
  assertEquals(lines, cases.map(([, column]) => column));
});

Deno.test('what the conversion does not know stops with the file, the model and the field', () => {
  const field = (text: string): string => `model T {\n  id Int @id\n  v ${text}\n}`;
  const block = (text: string): string => `model T {\n  id Int @id\n  v Int\n  ${text}\n}`;
  const cases: readonly (readonly [text: string, problem: string])[] = [
    [field('String @db.Nope'), 'T.v: The type @db.Nope is not supported for String.'],
    [field('Money'), 'T.v: The type "Money" is unknown.'],
    [field('Int @check(1)'), 'T.v: The attribute @check is not supported.'],
    [field('Int @default(uuid())'), 'T.v: The default "uuid()" is not supported for this type.'],
    [
      field('String @default(dbgenerated())'),
      'T.v: `dbgenerated()` hides the default. Write its SQL as text, such as `dbgenerated("now()")`.',
    ],
    [block('@@fulltext([v])'), 'T: The attribute @@fulltext is not supported.'],
    [block('@@index([w])'), 'T: @@index names the unknown field "w".'],
    [block('@@index([v], type: BlockRange)'), 'T: The type of the index is not supported.'],
    [
      block('@@schema("other")'),
      'T: It is in the PostgreSQL schema "other". Only the schema "public" can be adopted.',
    ],
    [
      'view V {\n  id Int @unique\n}',
      'V: A view cannot be converted. Remove this block and declare the view with `pgView` afterwards.',
    ],
    [
      'model A {\n  id Int @id\n  bs B[]\n}\nmodel B {\n  id Int @id\n}',
      'A.bs: The relation to B needs exactly one field that points back.',
    ],
    [
      'model T {\n  id Int @id\n  a A @relation(fields: [id], references: [id], onDelete: Go)\n}\n' +
      'model A {\n  id Int @id\n  t T?\n}',
      'T.a: The value of onDelete is not supported.',
    ],
    [
      'model T {\n  id String @id\n  user AuthUser @relation(fields: [id], references: [id])\n}\n' +
      'model AuthUser {\n  id String @id\n  t T?\n  @@map("auth_users")\n}',
      'T.user: The model AuthUser moves to the plugin space ns_auth. ' +
      'Remove this relation and keep its column.',
    ],
    [
      'model T {\n  id String @id\n  @@map("auth_users")\n  @@schema("crm")\n}',
      'T: It is in the PostgreSQL schema "crm". Only the schema "public" can be adopted.',
    ],
    ['widget T {\n}', 'Unknown block "widget".'],
    ['model T {\n  id Int @id', 'Expected the end of the line, but found the end of the file.'],
  ];
  const found = cases.map(([text]) =>
    resolveText(text).problems.map(({ file, line, model, field, message }) => {
      assertEquals([file, typeof line], ['schema/app.prisma', 'number']);
      const place = [model, field].filter(Boolean).join('.');
      return place ? `${place}: ${message}` : message;
    })
  );
  assertEquals(found, cases.map(([, problem]) => [problem]));
});

Deno.test('a model belongs to a plugin only when the plugin space takes its table', () => {
  const text = 'model AuthUser {\n  id String @id\n  @@map("auth_users")\n}';
  const model = { file: 'schema/app.prisma', model: 'AuthUser', table: 'auth_users' };
  const { pluginModels, models, problems } = resolveText(text);
  assertEquals([pluginModels, models, problems], [[{ ...model, space: 'ns_auth' }], [], []]);
  const missing = resolveText(text, false);
  assertEquals(missing.pluginModels, []);
  assertEquals(missing.problems.map(({ file, model }) => [file, model]), [[
    'schema/app.prisma',
    'AuthUser',
  ]]);
});

const RELATED = `
enum Status {
  OPEN @map("open")
  DONE

  @@map("status")
}

model User {
  id     Int    @id
  tenant String
  boss   User?  @relation("Boss", fields: [bossId], references: [id], onDelete: SetNull, map: "boss_fk")
  bossId Int?
  team   User[] @relation("Boss")
  posts  Post[]
  tags   Tag[]
  state  Status @default(OPEN)

  @@unique([tenant, id], map: "tenant_id")
  @@index([tenant(ops: raw("text_pattern_ops"), sort: Desc)], map: "tenant_desc", where: raw("tenant <> ''"))
}

model Post {
  tenant String
  nr     Int
  userId Int
  user   User   @relation(fields: [tenant, userId], references: [tenant, id], onDelete: Cascade, onUpdate: NoAction)

  @@id([tenant, nr])
  @@map("posts")
}

model Tag {
  id    Int    @id
  users User[]
}
`;

Deno.test('keys, indexes and foreign keys keep the names that they have in the database', () => {
  const { models, problems } = resolveText(RELATED);
  assertEquals(problems, []);
  assertEquals(models.map(({ model, table }) => [model, table]), [
    ['User', 'User'],
    ['Post', 'posts'],
    ['Tag', 'Tag'],
  ]);
  const schema = convert(RELATED);
  for (
    const part of [
      'pgEnum("status", ["open","DONE"])',
      'state: statusEnum("state").notNull().default("open")',
      'uniqueIndex("tenant_id").on(t.tenant, t.id)',
      'index("tenant_desc").on(t.tenant.desc().nullsFirst().op("text_pattern_ops"))' +
      ".where(sql`tenant <> ''`)",
      'primaryKey({ name: "posts_pkey", columns: [t.tenant, t.nr] })',
      // A self relation, a compound foreign key and the table of a many-to-many relation.
      `foreignKey({
    name: "boss_fk",
    columns: [t.bossId],
    foreignColumns: [user.id],
  }).onDelete("set null").onUpdate("cascade")`,
      `foreignKey({
    name: "posts_tenant_userId_fkey",
    columns: [t.tenant, t.userId],
    foreignColumns: [user.tenant, user.id],
  }).onDelete("cascade").onUpdate("no action")`,
      `export const tagToUser = pgTable("_TagToUser", {
  a: integer("A").notNull(),
  b: integer("B").notNull(),
}`,
      'primaryKey({ name: "_TagToUser_AB_pkey", columns: [t.a, t.b] })',
      'index("_TagToUser_B_index").on(t.b)',
    ]
  ) assertStringIncludes(schema, part);
});

Deno.test('the relation fields of the models become relations for relational queries', () => {
  const schema = convert(RELATED);
  assertEquals(
    schema.slice(schema.indexOf('  user: {\n    boss')),
    `  user: {
    boss: r.one.user({
      from: r.user.bossId,
      to: r.user.id,
    }),
    team: r.many.user({
      from: r.user.id,
      to: r.user.bossId,
    }),
    posts: r.many.post({
      from: [r.user.tenant, r.user.id],
      to: [r.post.tenant, r.post.userId],
    }),
    tags: r.many.tag({
      from: r.user.id.through(r.tagToUser.b),
      to: r.tag.id.through(r.tagToUser.a),
    }),
  },
  post: {
    user: r.one.user({
      from: [r.post.tenant, r.post.userId],
      to: [r.user.tenant, r.user.id],
      optional: false,
    }),
  },
  tag: {
    users: r.many.user({
      from: r.tag.id.through(r.tagToUser.a),
      to: r.user.id.through(r.tagToUser.b),
    }),
  },
}));
`,
  );
});
