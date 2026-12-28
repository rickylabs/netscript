import { assertEquals } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { nsAuthSpaceEmission as pgEmission } from '../database/postgres/emission.ts';
import { nsAuthMysqlSpaceEmission as mysqlEmission } from '../database/mysql/emission.ts';
import { nsAuthMssqlSpaceEmission as mssqlEmission } from '../database/mssql/emission.ts';
import { nsAuthSqliteSpaceEmission as sqliteEmission } from '../database/sqlite/emission.ts';
import { nsAuthSpace as pgSpace } from '../database/postgres/mod.ts';
import { nsAuthSpace as mysqlSpace } from '../database/mysql/mod.ts';
import { nsAuthSpace as mssqlSpace } from '../database/mssql/mod.ts';
import {
  nsAuthSpace as sqliteSpace,
  nsAuthTursoSpace as tursoSpace,
} from '../database/sqlite/mod.ts';
import { verifyAuthPlugin } from '../verify-plugin.ts';

async function readGenerated(dir: string) {
  const base = new URL(`../database/${dir}/`, import.meta.url);
  return {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
  };
}

Deno.test('plugin-auth verifyEmission passes across postgres, mysql, mssql, and sqlite', async () => {
  await verifyEmission(pgEmission, await readGenerated('postgres'));
  await verifyEmission(mysqlEmission, await readGenerated('mysql'));
  await verifyEmission(mssqlEmission, await readGenerated('mssql'));
  await verifyEmission(sqliteEmission, await readGenerated('sqlite'));

  assertEquals(pgSpace.dialect, 'postgres');
  assertEquals(pgSpace.namespace, 'ns_auth');
  assertEquals(mysqlSpace.dialect, 'mysql');
  assertEquals(mysqlSpace.namespace, 'ns_auth__');
  assertEquals(mssqlSpace.dialect, 'mssql');
  assertEquals(mssqlSpace.namespace, 'ns_auth');
  assertEquals(sqliteSpace.dialect, 'sqlite');
  assertEquals(sqliteSpace.namespace, 'ns_auth__');
  assertEquals(tursoSpace.dialect, 'turso');
  assertEquals(tursoSpace.namespace, 'ns_auth__');

  const verified = verifyAuthPlugin();
  assertEquals(verified.ok, true, JSON.stringify(verified.findings));
});
