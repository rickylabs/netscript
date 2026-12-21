import { assertEquals, assertThrows } from '@std/assert';
import { splitPostgresSql } from '../src/migrations/mod.ts';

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
