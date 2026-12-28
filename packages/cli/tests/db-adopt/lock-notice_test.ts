import { assertEquals } from '@std/assert';
import {
  findTableWork,
  type TableParts,
} from '../../src/kernel/adapters/database/drizzle/adopt-lock-notice.ts';

const PARTS: TableParts = new Map(
  ['auth_users', 'auth_sessions'].map((table) => [`table ${table}`, {
    table,
    owner: table,
    kind: 'table',
    state: '1',
  }]),
);

Deno.test('the lock notice names each table whose rows a statement changes', () => {
  const cases: readonly (readonly [sql: string, changed: readonly string[]])[] = [
    [`-- Every user gets a level.\nUPDATE "ns_auth"."auth_users" SET "level" = 1`, ['auth_users']],
    ['DELETE FROM ONLY auth_sessions', ['auth_sessions']],
    [
      `WITH old AS (DELETE FROM "auth_sessions" RETURNING "user_id")
       UPDATE "ns_auth"."auth_users" SET "level" = 1 FROM old`,
      ['auth_sessions', 'auth_users'],
    ],
    [`DO $$ BEGIN UPDATE "ns_auth"."auth_users" SET "level" = 1; END $$`, ['auth_users']],
    [`INSERT INTO "ns_auth"."auth_levels" VALUES (1)`, []],
    [
      `ALTER TABLE "auth_sessions" ADD FOREIGN KEY ("user_id") REFERENCES "auth_users" ON UPDATE CASCADE`,
      [],
    ],
    [`COMMENT ON TABLE "auth_users" IS 'UPDATE auth_users'`, []],
  ];
  for (const [statement, changed] of cases) {
    assertEquals(findTableWork(PARTS, PARTS, [statement]).changed, changed, statement);
  }
});
