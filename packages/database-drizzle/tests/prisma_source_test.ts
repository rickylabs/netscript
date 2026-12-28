/** Search for the files of a Prisma schema, as Prisma does it. */
import { assertEquals, assertMatch } from '@std/assert';
import { join } from '@std/path';
import { describePrismaCleanup, readPrismaSource } from '../src/prisma-source/mod.ts';

const MODEL = 'model T {\n  id Int @id\n}\n';
const WORKSPACE = 'database/postgres';
const CONFIG = `${WORKSPACE}/prisma.config.ts`;
const IMPORT = `import { defineConfig } from 'prisma/config';\n`;

type Files = Readonly<Record<string, string>>;

/** Read the source of a project, after `prepare` ran in its folder and before `restore` runs. */
async function readProject(
  files: Files,
  prepare?: (root: string) => Promise<void>,
  restore?: (root: string) => Promise<void>,
): ReturnType<typeof readPrismaSource> {
  const root = await Deno.makeTempDir({ prefix: 'ns-prisma-source-' });
  try {
    await Deno.mkdir(join(root, WORKSPACE), { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      await Deno.mkdir(join(root, path, '..'), { recursive: true });
      await Deno.writeTextFile(join(root, path), content);
    }
    await prepare?.(root);
    return await readPrismaSource(root, WORKSPACE);
  } finally {
    await restore?.(root);
    await Deno.remove(root, { recursive: true });
  }
}

/** The same result with the names of the files only. */
async function read(...args: Parameters<typeof readProject>): Promise<{
  readonly location?: string;
  readonly files: readonly string[];
  readonly unread: readonly string[];
  readonly problems: readonly string[];
}> {
  const source = await readProject(...args);
  return {
    ...(source.location === undefined ? {} : { location: source.location }),
    files: source.files.map(({ file }) => file).sort(),
    unread: source.unread.map(({ file }) => file).sort(),
    problems: source.problems.map(({ file, message }) => `${file}: ${message}`),
  };
}

Deno.test('every file below the schema folder is read, and a file outside it is reported', async () => {
  assertEquals(
    await read({
      [CONFIG]: `${IMPORT}export default defineConfig({ schema: 'schema' });`,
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

/** Config files in the forms that people write, all with the folder `models`. */
const READABLE: Readonly<Record<string, string>> = {
  'the file of the first releases': `import { defineConfig, env } from 'prisma/config';

function buildConnectionString(uri: string): string {
  return uri.replace("schema: 'other'", '');
}
const aspireDatabaseUrl = Deno.env.get('MAIN_URI');

export default defineConfig({
  schema: 'models',
  migrations: { path: 'migrations', seed: 'deno run -A seed.ts --schema other' },
  datasource: {
    url: aspireDatabaseUrl ? buildConnectionString(aspireDatabaseUrl) : env('DATABASE_URL'),
  },
});
`,
  'an example before the exported settings': `${IMPORT}
/* defineConfig({ schema: 'old' }) */
const example = "defineConfig({ schema: 'old' })";
const other = defineConfig({ schema: 'old' });
export default defineConfig({ schema: 'models' });`,
  'a call of another function with the same name': `import { defineConfig } from './mine.ts';
import { defineConfig as define } from '@prisma/config';
defineConfig({ schema: 'old' });
export default define({ schema: 'models' });`,
  'a named object': `import type { PrismaConfig } from 'prisma/config';
const config = { schema: './models' } satisfies PrismaConfig;
export { config as default };`,
  'a joined path': `${IMPORT}import path from 'node:path';
const folder = 'models';
export default defineConfig({ 'schema': path.join(import.meta.dirname, folder) });`,
  'a path from the URL of the file': `import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
export default { schema: resolve(here, \`models\`) };`,
  'a URL': `import { fileURLToPath } from 'node:url';
export default { schema: fileURLToPath(new URL('./' + 'models', import.meta.url)) };`,
};

Deno.test('the path comes from the exported settings of the Prisma config', async () => {
  for (const [name, text] of Object.entries(READABLE)) {
    const { files, problems } = await read({
      [CONFIG]: text,
      [`${WORKSPACE}/models/app.prisma`]: MODEL,
      [`${WORKSPACE}/spaces/app.prisma`]: MODEL,
    });
    assertEquals([name, files, problems], [name, [`${WORKSPACE}/models/app.prisma`], []]);
  }
  for (
    const [file, text] of [
      ['prisma.config.mjs', `export default { "schema": "./models" }`],
      ['prisma.config.cjs', `module.exports = { schema: __dirname + '/models' };`],
      ['.config/prisma.ts', `${IMPORT}export default defineConfig({ schema: '../models' })`],
      ['package.json', `{ "prisma": { "schema": "models" } }`],
    ]
  ) {
    const source = await readProject({
      [`${WORKSPACE}/${file}`]: text,
      [`${WORKSPACE}/models/app.prisma`]: MODEL,
    });
    assertEquals(
      [source.files.map(({ file }) => file), source.settings.map(({ file }) => file)],
      [[`${WORKSPACE}/models/app.prisma`], [`${WORKSPACE}/${file}`]],
    );
  }
});

Deno.test('a path that only the running config knows is a problem, not a guess', async () => {
  const PATH = /only known when the file runs/;
  const OBJECT = /not written as an object/;
  const cases: readonly (readonly [text: string, problem: RegExp])[] = [
    [`${IMPORT}export default defineConfig({ schema: Deno.env.get('SCHEMA') ?? 'schema' });`, PATH],
    [`${IMPORT}let schema = 'schema';\nexport default defineConfig({ schema });`, PATH],
    [`import { resolve } from 'node:path';\nexport default { schema: resolve('schema') };`, PATH],
    [`function join() { return 'other'; }\nexport default { schema: join('schema') };`, PATH],
    [`export default { get schema() { return 'schema'; } };`, PATH],
    [`export default { ...base, schema: 'schema' };`, /include another object/],
    [`export default { ['sche' + 'ma']: 'other', schema: 'schema' };`, /name that is only known/],
    [`export default { schema: 'schema', schema: 'other' };`, /more than one/],
    ['export default config;', OBJECT],
    [`export default defineConfig({ schema: 'schema' });`, OBJECT],
    [
      `const config = { schema: 'schema' };\nconfig.schema = 'other';\nexport default config;`,
      OBJECT,
    ],
    [`module.exports = { schema: 'schema' };\nmodule.exports.schema = 'other';`, OBJECT],
    [`export default {`, /not valid TypeScript/],
  ];
  for (const [text, problem] of cases) {
    const found = await read({ [CONFIG]: text, [`${WORKSPACE}/schema/app.prisma`]: MODEL });
    assertEquals([text, found.files], [text, []]);
    assertMatch(found.problems.join(), problem);
    assertMatch(found.problems.join(), /^database\/postgres\/prisma\.config\.ts: /);
  }
});

Deno.test('without settings the default places are read, and two of them are too many', async () => {
  for (const file of ['schema/app.prisma', 'schema.prisma', 'prisma/schema.prisma']) {
    const found = await read({ [`${WORKSPACE}/${file}`]: MODEL });
    assertEquals(found, { ...found, files: [`${WORKSPACE}/${file}`], unread: [], problems: [] });
  }
  const found = await read({
    [`${WORKSPACE}/schema.prisma`]: MODEL,
    'prisma/schema.prisma': MODEL,
    'prisma/shop/orders.prisma': MODEL,
  });
  assertEquals(found.files, [`${WORKSPACE}/schema.prisma`]);
  assertEquals(found.unread, ['prisma/schema.prisma', 'prisma/shop/orders.prisma']);
});

Deno.test('no folder below the schema is skipped, with and without settings', async () => {
  const nested = [
    '.generated/active.prisma',
    'app.prisma',
    'node_modules/x.prisma',
    'spaces/x.prisma',
  ]
    .map((file) => `${WORKSPACE}/schema/${file}`);
  const files = {
    ...Object.fromEntries(nested.map((file) => [file, MODEL])),
    [`${WORKSPACE}/spaces/y.prisma`]: MODEL,
    [`${WORKSPACE}/.generated/copy.prisma`]: MODEL,
  };
  const configs: readonly Files[] = [{}, { [CONFIG]: `export default { schema: 'schema' };` }];
  for (const settings of configs) {
    const found = await read({ ...files, ...settings });
    assertEquals(
      [found.files, found.unread, found.problems],
      [nested, [`${WORKSPACE}/spaces/y.prisma`], []],
    );
  }
});

Deno.test('a file that cannot be removed with its text is a problem', async () => {
  const found = await read({ 'shared/app.prisma': MODEL }, async (root) => {
    await Deno.mkdir(join(root, WORKSPACE, 'schema'));
    await Deno.symlink(
      join(root, 'shared', 'app.prisma'),
      join(root, WORKSPACE, 'schema', 'app.prisma'),
    );
  });
  assertEquals(found.problems, [
    `${WORKSPACE}/schema/app.prisma: This file is a link. Put the file itself here.`,
  ]);
  if (Deno.uid() === 0) return;
  const closed = await read(
    { [`${WORKSPACE}/schema.prisma`]: MODEL },
    (root) => Deno.mkdir(join(root, WORKSPACE, 'more'), { mode: 0o000 }),
    (root) => Deno.chmod(join(root, WORKSPACE, 'more'), 0o700),
  );
  assertEquals(closed.problems, [
    `${WORKSPACE}/more: The command cannot read this folder, which can have \`.prisma\` files.`,
  ]);
});

Deno.test('the record of a stopped run says which files are left', async () => {
  const converted = (file: string, content: string) => ({ file, path: file, content });
  const record = describePrismaCleanup([
    converted(`${WORKSPACE}/schema/removed.prisma`, MODEL),
    converted(`${WORKSPACE}/schema/left.prisma`, MODEL),
    converted(`${WORKSPACE}/schema/edited.prisma`, MODEL),
  ]);
  const files = {
    [`${WORKSPACE}/schema/left.prisma`]: MODEL,
    [`${WORKSPACE}/schema/edited.prisma`]: `${MODEL}// new\n`,
    [`${WORKSPACE}/schema/added.prisma`]: MODEL,
  };
  const source = await readProject({ ...files, [`${WORKSPACE}/prisma-cleanup.json`]: record });
  const names = (list: readonly { readonly file: string }[] = []) => list.map(({ file }) => file);
  assertEquals(names(source.cleanup?.files), [`${WORKSPACE}/schema/left.prisma`]);
  assertEquals(names(source.cleanup?.changed), [`${WORKSPACE}/schema/edited.prisma`]);
  assertEquals([names(source.files), names(source.unread)], [[], [
    `${WORKSPACE}/schema/added.prisma`,
  ]]);

  for (
    const text of ['{', '{}', record.replaceAll(`${WORKSPACE}/schema/`, '../'), record + record]
  ) {
    const { cleanup, problems } = await readProject({
      ...files,
      [`${WORKSPACE}/prisma-cleanup.json`]: text,
    });
    assertEquals(cleanup, undefined);
    assertMatch(problems[0].message, /not a record of `netscript db adopt`/);
  }
});

Deno.test('a recorded file behind a link is a problem, and never a file to remove', async () => {
  const OUTSIDE = 'This file is in a folder outside the project. Copy the folder into the project.';
  const LINK = 'This file is a link. Put the file itself here.';
  const outside = await Deno.makeTempDir({ prefix: 'ns-prisma-outside-' });
  try {
    await Deno.writeTextFile(join(outside, 'app.prisma'), MODEL);
    const cases = [
      ['schema/shop/app.prisma', 'schema/shop', outside, OUTSIDE],
      ['schema/app.prisma', 'schema/app.prisma', join(outside, 'app.prisma'), LINK],
      ['schema/gone.prisma', 'schema/gone.prisma', join(outside, 'gone.prisma'), LINK],
    ] as const;
    for (const [name, link, target, message] of cases) {
      const file = `${WORKSPACE}/${name}`;
      const { cleanup, unread, problems } = await readProject({
        [CONFIG]: `export default { schema: 'schema' };`,
        [`${WORKSPACE}/schema/left.prisma`]: MODEL,
        [`${WORKSPACE}/prisma-cleanup.json`]: describePrismaCleanup([
          { file, path: file, content: MODEL },
        ]),
      }, (root) => Deno.symlink(target, join(root, WORKSPACE, link)));
      assertEquals([cleanup?.files, cleanup?.changed], [[], []]);
      assertEquals(unread.map(({ file }) => file), [`${WORKSPACE}/schema/left.prisma`]);
      assertEquals(problems, [{ file, message }]);
    }
  } finally {
    await Deno.remove(outside, { recursive: true });
  }
});

Deno.test('a stopped run does not hide what the reader cannot read', async () => {
  const { cleanup, problems } = await readProject({
    [CONFIG]: 'export default config;',
    [`${WORKSPACE}/prisma-cleanup.json`]: describePrismaCleanup([]),
  });
  assertEquals(cleanup?.files, []);
  assertEquals(problems.map(({ file }) => file), [CONFIG]);
});
