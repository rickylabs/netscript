/** Search for the files of a Prisma schema, as Prisma does it. */
import { assertEquals } from '@std/assert';
import { join } from '@std/path';
import { readPrismaSchemaSource } from '../../src/kernel/adapters/database/adoption/prisma/schema-source.ts';
import { type PrismaFiles, writePrismaFiles } from '../support/adopt-workspace.ts';

const MODEL = 'model T {\n  id Int @id\n}\n';
const WORKSPACE = 'database/postgres';

interface FoundSource {
  readonly location?: string;
  readonly files: readonly string[];
  readonly unread: readonly string[];
  readonly problems: readonly string[];
}

async function read(files: PrismaFiles): Promise<FoundSource> {
  const root = await Deno.makeTempDir({ prefix: 'ns-prisma-source-' });
  try {
    await Deno.mkdir(join(root, WORKSPACE), { recursive: true });
    await writePrismaFiles(root, files);
    const source = await readPrismaSchemaSource(root, join(root, WORKSPACE));
    return {
      ...(source.location === undefined ? {} : { location: source.location }),
      files: source.files.map(({ file }) => file).sort(),
      unread: source.unread.map(({ file }) => file).sort(),
      problems: source.problems.map(({ file, message }) => `${file}: ${message}`),
    };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test('every file below the schema folder is read, and a file outside it is reported', async () => {
  assertEquals(
    await read({
      [`${WORKSPACE}/prisma.config.ts`]: `export default defineConfig({ schema: 'schema' });`,
      [`${WORKSPACE}/schema/schema.prisma`]: MODEL,
      [`${WORKSPACE}/schema/shop/orders/orders.prisma`]: MODEL,
      [`${WORKSPACE}/old/orders.prisma`]: MODEL,
      [`${WORKSPACE}/node_modules/x/schema.prisma`]: MODEL,
    }),
    {
      location: `${WORKSPACE}/schema`,
      files: [
        `${WORKSPACE}/schema/schema.prisma`,
        `${WORKSPACE}/schema/shop/orders/orders.prisma`,
      ],
      unread: [`${WORKSPACE}/old/orders.prisma`],
      problems: [],
    },
  );
});

Deno.test('the path comes from the Prisma config, from package.json, or from the default places', async () => {
  const configs: readonly (readonly [file: string, text: string])[] = [
    ['prisma.config.ts', `export default defineConfig({ schema: 'models' });`],
    [
      'prisma.config.ts',
      `// schema: 'other'
export default defineConfig({
  migrations: { path: 'migrations', seed: "tool --schema other" },
  schema: path.join(import.meta.dirname, 'models'),
});`,
    ],
    ['prisma.config.mjs', `export default { "schema": "./models" }`],
    ['.config/prisma.ts', `export default defineConfig({ schema: '../models' })`],
    ['package.json', `{ "prisma": { "schema": "models" } }`],
  ];
  for (const [file, text] of configs) {
    const found = await read({
      [`${WORKSPACE}/${file}`]: text,
      [`${WORKSPACE}/models/app.prisma`]: MODEL,
    });
    assertEquals([file, found.files], [file, [`${WORKSPACE}/models/app.prisma`]]);
  }
  for (const file of ['schema/app.prisma', 'schema.prisma', 'prisma/schema.prisma']) {
    const found = await read({ [`${WORKSPACE}/${file}`]: MODEL });
    assertEquals(found, { ...found, files: [`${WORKSPACE}/${file}`], unread: [], problems: [] });
  }
});

Deno.test('a path that only the running config knows is a problem, not a guess', async () => {
  const cases: readonly (readonly [text: string, problem: string])[] = [
    [
      'export default defineConfig({ schema: process.env.SCHEMA });',
      "The path in `schema` is not written as text. Write it as text, such as `schema: 'schema'`.",
    ],
    [
      'export default defineConfig({ ...base });',
      'The settings include another object, which can change the schema path.',
    ],
    ['export default config;', 'The settings are not written as an object in this file.'],
  ];
  for (const [text, problem] of cases) {
    const found = await read({
      [`${WORKSPACE}/prisma.config.ts`]: text,
      [`${WORKSPACE}/schema/app.prisma`]: MODEL,
    });
    assertEquals([found.files, found.problems], [[], [
      `${WORKSPACE}/prisma.config.ts: ${problem}`,
    ]]);
  }
});
