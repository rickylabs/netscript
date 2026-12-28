/** Tables of an adopted `public` schema that the workspace does not manage. */
import { assertEquals } from '@std/assert';
import type { CatalogDifference } from '../../src/kernel/application/database/adopt-schema-plan.ts';
import {
  buildMatchesCatalogCallback,
  loadWorkspaceSpaces,
} from '../../src/kernel/adapters/database/drizzle/catalog-matcher.ts';
import { parseUnmanagedTables } from '../../src/kernel/adapters/database/drizzle/fast-schema-parser.ts';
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

Deno.test('the names come from the option of the space, and not from a comment', () => {
  assertEquals(
    parseUnmanagedTables(`// unmanagedTables: ['no']
export const space = defineDbSpace('public', {
  /* unmanagedTables: ['no'] */
  unmanagedTables: ['Audit Log', /* 'no' */ "it's", \`plain\`], // 'no'
  dependsOn: ['ns_auth'],
});`),
    ['Audit Log', "it's", 'plain'],
  );
  assertEquals(parseUnmanagedTables(`const text = "unmanagedTables: ['no']";`), []);
  assertEquals(parseUnmanagedTables(`defineDbSpace('public', { schema: {} })`), []);
});
