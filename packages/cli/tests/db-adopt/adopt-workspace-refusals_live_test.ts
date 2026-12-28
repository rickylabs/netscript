/**
 * Live PostgreSQL proof that `netscript db adopt` changes neither the database nor a file when a
 * part of the workspace cannot be adopted.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assertEquals, assertMatch } from '@std/assert';
import { join } from '@std/path';
import { ADMIN_URL, readJournals, readRows, SPACES } from '../support/adopt-plugins.ts';
import { PLUGIN_SQL, SHOP, SHOP_SQL } from '../support/adopt-shop.ts';
import {
  adopt,
  type AdoptTestDatabase,
  type PrismaFiles,
  readDefinitions,
  readTree,
  withAdoptDatabase,
  withPrismaProject,
  writePrismaFiles,
} from '../support/adopt-workspace.ts';

interface Project {
  readonly root: string;
  readonly workspace: string;
}

async function readState({ root }: Project, database: AdoptTestDatabase) {
  return {
    files: await readTree(root),
    definitions: await readDefinitions(database, ['public', ...SPACES]),
    rows: await readRows(database),
  };
}

/** Run the command, and prove that it stops with a reason and that nothing changed. */
async function assertRefused(
  project: Project,
  database: AdoptTestDatabase,
  reason: RegExp,
): Promise<void> {
  const before = await readState(project, database);
  const result = await adopt({ projectRoot: project.root, ownerUrl: database.url })
    .catch((error: unknown) => String(error));
  assertEquals(await readState(project, database), before);
  if (typeof result === 'string') throw new Error(result);
  assertEquals([result.exitCode, result.stage], [2, 'preflight_failed']);
  assertMatch(JSON.stringify([result.schema?.problems, result.schema?.conflicts]), reason);
}

Deno.test({
  name: 'db adopt changes neither the database nor a file when something would get lost',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(SHOP, (project) =>
      withAdoptDatabase(ADMIN_URL, async (database) => {
        const { root, workspace } = project;
        await database.run(SHOP_SQL + PLUGIN_SQL);
        const stops = (reason: RegExp) => assertRefused(project, database, reason);
        const extra = async (path: string, text: string, reason: RegExp): Promise<void> => {
          await writePrismaFiles(workspace, { [path]: text });
          await stops(reason);
          await Deno.remove(join(workspace, path));
        };
        const model = (body: string): string => `model Late {\n  id Int @id\n  ${body}\n}\n`;

        await extra('old/late.prisma', model(''), /old\/late\.prisma.*Prisma does not read/);
        await extra('schema/late.prisma', model('a Int @odd'), /late\.prisma.*"Late".*odd/);
        await extra(
          'schema/late.prisma',
          model('@@schema("sales")'),
          /late\.prisma.*"Late".*sales/,
        );
        await extra('schema/late.prisma', model(''), /"table":"Late","expected":"table"/);
        await extra('schema/late.prisma', 'model Late {', /late\.prisma/);
        await Deno.writeTextFile(join(workspace, 'mod.ts'), '');
        if (Deno.uid() !== 0) {
          await Deno.chmod(join(workspace, 'mod.ts'), 0o444);
          await stops(/"file":"database\/postgres\/mod\.ts","message":"The command cannot write/);
          await Deno.chmod(join(workspace, 'mod.ts'), 0o644);
          await Deno.chmod(join(root, 'database'), 0o555);
          await stops(/"file":"database","message":"The command cannot write/);
          await Deno.chmod(join(root, 'database'), 0o755);
        }
        assertEquals((await adopt({ projectRoot: root, ownerUrl: database.url })).exitCode, 0);
      })),
});

interface Refusal {
  readonly name: string;
  readonly files?: PrismaFiles;
  /** Statements after the ones of Prisma, or all statements of the database. */
  readonly change?: readonly string[];
  readonly database?: readonly string[];
  readonly reason: RegExp;
}

const USER_IN_CRM = `model Contact {
  id String @id

  @@map("auth_users")
  @@schema("crm")
}
`;

const REFUSALS: readonly Refusal[] = [{
  name: 'a model in another PostgreSQL schema with the name of a plugin table',
  files: { 'schema/crm.prisma': USER_IN_CRM },
  reason: /"file":"database\/postgres\/schema\/crm\.prisma".*"model":"Contact".*schema \\"crm\\"/,
}, {
  name: 'a model of a plugin that the database does not have',
  change: [`DROP TABLE "auth_verifications"`],
  reason: /"file":"database\/postgres\/schema\/auth\.prisma".*"model":"AuthVerification"/,
}, {
  name: 'a database of another application',
  database: [PLUGIN_SQL, `CREATE TABLE "other" ("id" integer PRIMARY KEY)`],
  reason: /"table":"Item","expected":"table"/,
}, {
  name: 'a default that needs a sequence of the database',
  change: [
    `CREATE SEQUENCE "order_numbers" START 1000`,
    `ALTER TABLE "Item" ALTER COLUMN "amount" SET DEFAULT nextval('order_numbers')`,
  ],
  reason:
    /"file":"database\/postgres\/schema\/shop\/item\.prisma","model":"Item".*sequence order_n/,
}, {
  name: 'a default that needs a function of the database',
  change: [
    `CREATE FUNCTION next_amount() RETURNS integer LANGUAGE sql AS 'SELECT 7'`,
    `ALTER TABLE "Item" ALTER COLUMN "amount" SET DEFAULT next_amount()`,
  ],
  reason: /"file":"database\/postgres\/schema\/shop\/item\.prisma","model":"Item".*next_amount\(\)/,
}, {
  name: 'a config whose schema is not a fixed value',
  files: {
    'prisma.config.ts': `import { defineConfig } from 'prisma/config';
// schema: 'schema'
export default defineConfig({ schema: Deno.env.get('SCHEMA') ?? 'schema' });
`,
  },
  reason: /"file":"database\/postgres\/prisma\.config\.ts"/,
}, {
  name: 'a journal with another version of the first migration',
  change: [
    `CREATE TABLE "__ns_migrations" (seq bigserial PRIMARY KEY, id text NOT NULL UNIQUE,
       digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`,
    `INSERT INTO "__ns_migrations" (id, digest) VALUES ('0001_init', '${'0'.repeat(64)}')`,
  ],
  reason: /another version of .*0001_init/,
}];

Deno.test({
  name: 'db adopt names the file and the model that it cannot adopt',
  ignore: !ADMIN_URL,
  fn: async (test) => {
    for (const { name, files, change = [], database: own, reason } of REFUSALS) {
      await test.step(
        name,
        () =>
          withPrismaProject(
            { ...SHOP, ...files },
            (project) =>
              withAdoptDatabase(ADMIN_URL, async (database) => {
                if (own) {
                  await database.run(own.join(''));
                } else {
                  await database.run(SHOP_SQL + PLUGIN_SQL);
                  await database.run(change);
                }
                await assertRefused(project, database, reason);
              }),
          ),
      );
    }
  },
});

Deno.test({
  name: 'db adopt records nothing in the next database without a confirmation',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(SHOP, ({ root }) =>
      withAdoptDatabase(ADMIN_URL, async (first) => {
        await first.run(SHOP_SQL);
        await first.run(PLUGIN_SQL);
        assertEquals((await adopt({ projectRoot: root, ownerUrl: first.url })).exitCode, 0);
        const files = await readTree(root);
        await withAdoptDatabase(ADMIN_URL, async (next) => {
          await next.run(SHOP_SQL);
          let asked = 0;
          const run = (answer: boolean) =>
            adopt({ projectRoot: root, ownerUrl: next.url, yes: false }, {
              confirm: () => {
                asked++;
                return Promise.resolve(answer);
              },
            });
          const declined = await run(false);
          assertEquals([declined.exitCode, declined.stage, asked], [3, 'aborted', 1]);
          assertEquals(await readJournals(next), []);
          assertEquals((await run(true)).workspaceCutover?.baseline?.status, 'recorded');
          assertEquals((await readJournals(next)).map(([space, id]) => [space, id]), [
            ['public', '0001_init'],
          ]);
          // Everything is done, so there is nothing to confirm.
          assertEquals([(await run(false)).exitCode, asked], [0, 2]);

          await next.run([`UPDATE "__ns_migrations" SET "digest" = 'other'`]);
          const journal = await readJournals(next);
          const changed = await run(true);
          assertEquals([changed.exitCode, changed.stage], [2, 'preflight_failed']);
          assertMatch(changed.schema!.problems[0].message, /another version of .*0001_init/);
          assertEquals(await readJournals(next), journal);
        });
        assertEquals(await readTree(root), files);
      })),
});
