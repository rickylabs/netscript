import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { buildPostgresConnectionString } from '../../mod.ts';
import { DbError, requireRow } from '../../src/contracts/mod.ts';

Deno.test('docs: builds a PostgreSQL connection string from parts', () => {
  const url = buildPostgresConnectionString({
    host: 'localhost',
    port: 5432,
    database: 'app',
    user: 'app',
    password: 'secret',
  });

  assertEquals(url, 'postgresql://app:secret@localhost:5432/app');
});

Deno.test('docs: requireRow selects one row or throws DbError', () => {
  const row = requireRow([{ id: 'ord_1' }], { space: 'orders', entity: 'order' });
  assertEquals(row.id, 'ord_1');

  const missing = assertThrows(
    () => requireRow([], { space: 'orders', entity: 'order' }),
    DbError,
  );
  assertEquals(missing.code, 'db.query.not_found');
});
