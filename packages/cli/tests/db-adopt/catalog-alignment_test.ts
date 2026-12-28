/** Statements that give a table the definitions of another one. */
import { assertEquals, assertThrows } from '@std/assert';
import { alignCatalog } from '../../src/kernel/adapters/database/adoption/catalog/catalog-alignment.ts';
import type {
  CatalogTable,
  SchemaCatalog,
} from '../../src/kernel/adapters/database/adoption/catalog/schema-catalog.ts';

type TableParts = Partial<{
  columns: Record<string, { type: string; notNull: boolean; default?: string; generated?: string }>;
  indexes: Record<string, string>;
  constraints: Record<string, [kind: 'p' | 'u' | 'f' | 'c', definition: string]>;
}>;

function catalog(tables: Record<string, TableParts>): SchemaCatalog {
  return {
    enums: new Map(),
    objects: [],
    tables: new Map(
      Object.entries(tables).map(([name, { columns, indexes, constraints }]): [
        string,
        CatalogTable,
      ] => [name, {
        columns: new Map(Object.entries(columns ?? {})),
        indexes: new Map(Object.entries(indexes ?? {})),
        constraints: new Map(
          Object.entries(constraints ?? {}).map((
            [constraint, [kind, definition]],
          ) => [constraint, { kind, definition }]),
        ),
        attachments: [],
      }]),
    ),
  };
}

Deno.test('a definition with the same name and another text is replaced, and an extra one stays', () => {
  const { statements, kept } = alignCatalog(
    catalog({
      t: {
        columns: { a: { type: 'integer', notNull: false, default: '1' } },
        indexes: {
          same: 'CREATE INDEX same ON t USING btree (a)',
          changed: 'CREATE INDEX changed ON t USING btree (a)',
          old: 'CREATE INDEX old ON t USING btree (a)',
          mine: 'CREATE INDEX mine ON t USING hash (a)',
        },
        constraints: { positive: ['c', 'CHECK ((a > 0))'] },
      },
    }),
    catalog({
      t: {
        columns: { a: { type: 'integer', notNull: true } },
        indexes: {
          same: 'CREATE INDEX same ON t USING btree (a)',
          changed: 'CREATE INDEX changed ON t USING btree (a DESC)',
          added: 'CREATE INDEX added ON t USING btree (a, b)',
        },
        constraints: { positive: ['c', 'CHECK ((a >= 0))'] },
      },
      absent: {},
    }),
    {
      obsoleteIndexes: new Set(['old']),
      constraintTexts: new Map([['positive', 'CHECK ("a" >= 0)']]),
    },
  );
  assertEquals(statements, [
    'ALTER TABLE "t" DROP CONSTRAINT "positive"',
    'DROP INDEX "changed"',
    'DROP INDEX "old"',
    'ALTER TABLE "t" ALTER COLUMN "a" DROP DEFAULT',
    'ALTER TABLE "t" ALTER COLUMN "a" SET NOT NULL',
    'ALTER TABLE "t" ADD CONSTRAINT "positive" CHECK ("a" >= 0)',
    'CREATE INDEX changed ON t USING btree (a DESC)',
    'CREATE INDEX added ON t USING btree (a, b)',
  ]);
  assertEquals(kept, [{
    table: 't',
    definition: 'index "mine"',
    text: 'CREATE INDEX mine ON t USING hash (a)',
  }]);
});

Deno.test('a constraint takes its new name and an index becomes a constraint without a new build', () => {
  const { statements } = alignCatalog(
    catalog({
      t: {
        indexes: { t_email_key: 'CREATE UNIQUE INDEX t_email_key ON t USING btree (email)' },
        constraints: { t_pk: ['p', 'PRIMARY KEY (id)'] },
      },
    }),
    catalog({
      t: {
        constraints: {
          t_pkey: ['p', 'PRIMARY KEY (id)'],
          t_email_key: ['u', 'UNIQUE (email)'],
        },
      },
    }),
  );
  assertEquals(statements, [
    'ALTER TABLE "t" RENAME CONSTRAINT "t_pk" TO "t_pkey"',
    'ALTER TABLE "t" ADD CONSTRAINT "t_email_key" UNIQUE USING INDEX "t_email_key"',
  ]);
});

Deno.test('foreign keys leave before a key changes and come back after it', () => {
  const reference: [kind: 'f', definition: string] = ['f', 'FOREIGN KEY (t) REFERENCES t(id)'];
  const { statements } = alignCatalog(
    catalog({
      t: { constraints: { t_pkey: ['p', 'PRIMARY KEY (id)'] } },
      child: { constraints: { child_fk: reference } },
    }),
    catalog({
      t: { constraints: { t_pkey: ['p', 'PRIMARY KEY (id, tenant)'], t_id: ['u', 'UNIQUE (id)'] } },
      child: { constraints: { child_fk: reference } },
    }),
  );
  assertEquals(statements, [
    'ALTER TABLE "child" DROP CONSTRAINT "child_fk"',
    'ALTER TABLE "t" DROP CONSTRAINT "t_pkey"',
    'ALTER TABLE "t" ADD CONSTRAINT "t_pkey" PRIMARY KEY (id, tenant)',
    'ALTER TABLE "t" ADD CONSTRAINT "t_id" UNIQUE (id)',
    'ALTER TABLE "child" ADD CONSTRAINT "child_fk" FOREIGN KEY (t) REFERENCES t(id)',
  ]);
});

Deno.test('a column with rows is never dropped to change how its value comes about', () => {
  const generated = catalog({
    t: { columns: { a: { type: 'text', notNull: false, generated: 'ALWAYS AS (b) STORED' } } },
  });
  const plain = catalog({ t: { columns: { a: { type: 'text', notNull: false } } } });
  for (const [from, to] of [[generated, plain], [plain, generated]] as const) {
    assertThrows(() => alignCatalog(from, to), TypeError, '"t"."a" cannot change');
    assertEquals(alignCatalog(from, to, { emptyTables: true }).statements.length, 1);
  }
});
