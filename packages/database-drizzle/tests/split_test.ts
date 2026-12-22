import { assertEquals, assertThrows } from '@std/assert';
import { adapterCommand } from '../src/domain/split.ts';
import { splitPostgresSql, splitSqlForDialect } from '../src/migrations/mod.ts';

Deno.test('the shipped sagas command outbox is one complete procedural statement', async () => {
  const source = await Deno.readTextFile(
    new URL('../../../plugins/sagas/database/command-outbox.migration.sql', import.meta.url),
  );
  const expected = source.trim().slice(0, -1);
  assertEquals(source.trim().endsWith('$netscript$;'), true);
  assertEquals(expected.match(/END IF;/g)?.length, 3);
  assertEquals(splitPostgresSql(source), [expected]);
  assertEquals(splitPostgresSql(source + '\n--> statement-breakpoint\nSELECT 1;'), [
    expected,
    'SELECT 1',
  ]);
});

Deno.test('PostgreSQL lexer preserves delimited strings, identifiers, parameters and comments', () => {
  const statements = [
    "SELECT 'doubled ''; quote', 'ends in \\'",
    "SELECT E'escaped \\'; quote', e'\\\\;x'",
    'SELECT "a"";b" FROM t',
    'DO $$ BEGIN PERFORM 1; END $$',
    'DO $T_9$ BEGIN PERFORM $t_9$; -- comment\n--> statement-breakpoint\nEND $T_9$',
    'DO $ä$ BEGIN NULL; END $ä$',
    '/* -- ; /* inside */ ; */ SELECT with$tag$, $1',
    "SELECT '--> statement-breakpoint;$$' -- ; $not_closed$\nFROM t",
  ];
  assertEquals(splitPostgresSql(statements.join(';\r\n') + '; -- only'), statements);
  assertEquals(
    splitPostgresSql(
      'select 1\n--> statement-breakpoint\nselect 2;--> statement-breakpoint\r\nselect 3',
    ),
    ['select 1', 'select 2', 'select 3'],
  );
  assertEquals(splitPostgresSql(';-- note;\n/**/; --nothing'), []);
  assertEquals(splitPostgresSql('select 1 -- ;\r;select 2;'), ['select 1 -- ;', 'select 2']);
});

Deno.test('invalid trailing statements invalidate the complete input', () => {
  for (const broken of ["'", '"', '/* /* */', '$ty$not $Ty$', '$$', "E'x\\'", '/*']) {
    assertThrows(() => splitPostgresSql('select 1;' + broken), SyntaxError);
  }
});

Deno.test('splitSqlForDialect handles MySQL, MSSQL, and SQLite/Turso syntax cleanly', () => {
  // MySQL: backtick identifiers, backslash escapes, and # comments.
  assertEquals(
    splitSqlForDialect(
      'mysql',
      "CREATE TABLE `orders__a;b` (v VARCHAR(32) DEFAULT 'x\\';y'); # comment ;\nSELECT 1;",
    ),
    ["CREATE TABLE `orders__a;b` (v VARCHAR(32) DEFAULT 'x\\';y')", '# comment ;\nSELECT 1'],
  );
  assertThrows(() => splitSqlForDialect('mysql', 'SELECT `unterminated'), SyntaxError);

  // MSSQL: bracket identifiers and GO batch lines (ignoring GO inside strings/comments).
  assertEquals(
    splitSqlForDialect(
      'mssql',
      "CREATE TABLE [orders].[a;b] (v NVARCHAR(32) DEFAULT N'a\nGO\nb');\nGO\n-- GO\nSELECT 1;",
    ),
    ["CREATE TABLE [orders].[a;b] (v NVARCHAR(32) DEFAULT N'a\nGO\nb')", '-- GO\nSELECT 1'],
  );
  assertThrows(() => splitSqlForDialect('mssql', 'SELECT [unterminated'), SyntaxError);

  // SQLite & Turso: CREATE [TEMP|TEMPORARY] TRIGGER ... BEGIN ...; ...; END; stays intact.
  const trigger = [
    'CREATE TABLE orders__items (id INTEGER PRIMARY KEY, updated_at TEXT);',
    'CREATE TRIGGER orders__items_touch AFTER UPDATE ON orders__items BEGIN',
    '  UPDATE orders__items SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;',
    '  SELECT 1;',
    'END;',
    'CREATE TEMPORARY TRIGGER orders__items_tmp AFTER INSERT ON orders__items BEGIN SELECT 2; END;',
  ].join('\n');
  for (const dialect of ['sqlite', 'turso'] as const) {
    const parts = splitSqlForDialect(dialect, trigger);
    assertEquals(parts.length, 3);
    assertEquals(parts[0], 'CREATE TABLE orders__items (id INTEGER PRIMARY KEY, updated_at TEXT)');
    assertEquals(parts[1].startsWith('CREATE TRIGGER orders__items_touch'), true);
    assertEquals(parts[1].endsWith('END'), true);
    assertEquals(parts[2].startsWith('CREATE TEMPORARY TRIGGER orders__items_tmp'), true);
  }
  assertThrows(
    () =>
      splitSqlForDialect('sqlite', 'CREATE TRIGGER orders__bad AFTER INSERT ON t BEGIN SELECT 1;'),
    SyntaxError,
  );

  // Adapter transaction verbs include MSSQL SAVE TRAN / TRANSACTION.
  for (
    const cmd of ['SAVE TRAN sp_1', 'SAVE TRANSACTION sp_2', 'BEGIN TRANSACTION', 'ROLLBACK TRAN']
  ) {
    assertEquals(adapterCommand(cmd), true);
  }
});
