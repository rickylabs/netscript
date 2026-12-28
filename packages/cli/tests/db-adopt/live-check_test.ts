/** Tables of an adopted `public` schema that the workspace does not manage. */
import { assertEquals, assertMatch, assertRejects } from '@std/assert';
import { join } from '@std/path';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import type { CatalogDifference } from '../../src/kernel/application/database/adopt-schema-plan.ts';
import {
  buildMatchesCatalogCallback,
  loadWorkspaceSpaces,
} from '../../src/kernel/adapters/database/drizzle/catalog-matcher.ts';
import { runDrizzleCheck } from '../../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { inspectDrizzleWorkspace } from '../../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';
import { writePrismaFiles } from '../support/adopt-workspace.ts';

const ORDERS = new Map([['Order', new Map([['id', { typeNorm: 'integer', notNull: true }]])]]);
const COLUMN = { rel: 'Order', col: 'id', typ: 'integer', not_null: true };
const other = (rel: string) => ({ rel, col: 'id', typ: 'text', not_null: true });

function compare(
  rows: readonly Record<string, unknown>[],
  options: { readonly unmanaged?: readonly string[] } = {},
): readonly [matches: boolean, differences: readonly CatalogDifference[]] {
  const space = 'public';
  const differences: CatalogDifference[] = [];
  const matches = buildMatchesCatalogCallback(new Map([[space, ORDERS]]), 'postgres', {
    unmanagedTables: new Map([[space, options.unmanaged ?? []]]),
    onDifferences: (_space, found) => differences.push(...found),
  })(space, rows);
  return [matches, differences];
}

Deno.test('the live check leaves out the tables that the space names', () => {
  assertEquals(compare([COLUMN, other('Audit Log')], { unmanaged: ['Audit Log'] }), [true, []]);
});

Deno.test('only an adopted space has unmanaged tables, and the Prisma journal is always one', async () => {
  const workspace = await Deno.makeTempDir({ prefix: 'ns-live-check-' });
  const write = (space: string, text: string): Promise<void> =>
    writePrismaFiles(workspace, {
      [`spaces/${space}/space.ts`]:
        `export const space = defineDbSpace('${space}', {\n${text}});\n`,
      [`spaces/${space}/migrations.generated.ts`]: 'export const migrations = [];\n',
    });
  try {
    await write('public', "  adoptPublic: true,\n  unmanagedTables: ['Audit Log'],\n");
    await write('shop', "  unmanagedTables: ['Audit Log'],\n");
    const spaces = await loadWorkspaceSpaces(workspace);
    assertEquals(spaces.map(({ space, unmanagedTables }) => [space.id, unmanagedTables]), [
      ['public', ['_prisma_migrations', 'Audit Log']],
      ['shop', []],
    ]);
  } finally {
    await Deno.remove(workspace, { recursive: true });
  }
});

Deno.test('the live check names every difference', () => {
  const table = { space: 'public', table: 'Audit Log', actual: 'table' };
  assertEquals(compare([COLUMN, other('Audit Log')]), [false, [table]]);
  assertEquals(compare([COLUMN, other('Audit Log')], { unmanaged: ['Audit'] }), [false, [table]]);
  assertEquals(compare([]), [false, [{ space: 'public', table: 'Order', expected: 'table' }]]);
  assertEquals(compare([{ ...COLUMN, typ: 'bigint' }]), [false, [{
    space: 'public',
    table: 'Order',
    part: 'column "id"',
    expected: 'integer NOT NULL',
    actual: 'bigint NOT NULL',
  }]]);
});

const PUBLIC_SPACE = `import { defineDbSpace } from '@netscript/database-drizzle';
export const appSpace = defineDbSpace('public', { OPTIONS });
`;

Deno.test('a check does not take the text of a name or of a default for code', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-source-files-' });
  try {
    const sql =
      `CREATE TABLE "Company.People" ("id" integer PRIMARY KEY, "boss" integer, "note" text);
ALTER TABLE "Company.People" ADD CONSTRAINT "boss" FOREIGN KEY ("boss")
  REFERENCES "Company.People"("id");`;
    const migration = { id: '0001_init', sql, digest: await migrationDigest(sql) };
    const column = { type: 'integer', notNull: false };
    await writePrismaFiles(join(root, 'database', 'postgres'), {
      'drizzle.config.ts': `export default defineConfig({ dialect: 'postgresql' });\n`,
      'spaces/public/space.ts': PUBLIC_SPACE.replace('OPTIONS', 'dependsOn: []'),
      'spaces/public/schema.ts': `export const people = pgTable("Company.People", {
  id: integer("id").primaryKey(),
  boss: integer("boss"),
  note: text("note").default("pgTable('phantom', { id: integer('id') })"),
});
`,
      'spaces/public/snapshot.json': JSON.stringify({
        tables: { 'Company.People': { columns: { id: column, boss: column, note: column } } },
      }),
      'spaces/public/migrations.generated.ts': `export const migrations = [${
        JSON.stringify(migration)
      }];\n`,
    });
    const { exitCode, findings, spaces } = await inspectDrizzleWorkspace({ projectRoot: root });
    assertEquals([exitCode, findings], [0, []]);
    assertEquals(spaces.map(({ tables }) => tables), [['Company.People']]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('the checks stop at a space whose settings they cannot read', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-source-files-' });
  const workspaceDir = join(root, 'database', 'postgres');
  try {
    await writePrismaFiles(workspaceDir, {
      'drizzle.config.ts':
        `// dialect: 'none'\nexport default defineConfig({ dialect: 'postgresql' });`,
      'spaces/public/space.ts': PUBLIC_SPACE.replace(
        'OPTIONS',
        `unmanagedTables: [true ? 'Legacy' : 'Audit']`,
      ),
      'spaces/public/migrations.generated.ts': 'export const migrations = [];\n',
    });
    const place = /spaces\/public\/space\.ts: The names in `unmanagedTables` are not written/;
    const { exitCode, findings } = await inspectDrizzleWorkspace({ projectRoot: root });
    assertEquals([exitCode, findings.map(({ code }) => code)], [4, ['invalid_space']]);
    assertMatch(findings[0].message, place);
    const live = await runDrizzleCheck({
      projectRoot: root,
      workspaceDir,
      target: 'main',
      engine: 'postgres',
      live: true,
      connectionUrl: 'postgresql://127.0.0.1:1/unused',
    });
    assertEquals([live.exitCode, live.offlineReport.findings], [4, findings]);
    // Commands that change the database use the same reader.
    const error = await assertRejects(() => loadWorkspaceSpaces(workspaceDir), Error);
    assertMatch(error.message, place);
    assertEquals((error as { exitCode?: number }).exitCode, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
