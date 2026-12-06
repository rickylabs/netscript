import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  buildMysqlConnectionString,
  getMysqlConfigFromEnv,
  parseMysqlConnectionString,
} from '../adapters/mysql.adapter.ts';

Deno.test('parseMysqlConnectionString parses allowPublicKeyRetrieval=true|false|1|0 and rejects invalid values', () => {
  const omitted = parseMysqlConnectionString('mysql://app:secret@db.local:3306/netscript');
  assertEquals(omitted.allowPublicKeyRetrieval, undefined);

  const enabled = parseMysqlConnectionString(
    'mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=true',
  );
  assertEquals(enabled.allowPublicKeyRetrieval, true);

  const disabled = parseMysqlConnectionString(
    'mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=false',
  );
  assertEquals(disabled.allowPublicKeyRetrieval, false);

  const numericOne = parseMysqlConnectionString(
    'mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=1',
  );
  assertEquals(numericOne.allowPublicKeyRetrieval, true);

  const numericZero = parseMysqlConnectionString(
    'mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=0',
  );
  assertEquals(numericZero.allowPublicKeyRetrieval, false);

  const caseInsensitive = parseMysqlConnectionString(
    'mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=%20FALSE%20&poolSize=8&timeout=5000',
  );
  assertEquals(caseInsensitive.allowPublicKeyRetrieval, false);
  assertEquals(caseInsensitive.poolSize, 8);
  assertEquals(caseInsensitive.timeout, 5000);

  for (const invalid of ['maybe', 'no', '']) {
    const err = assertThrows(
      () =>
        parseMysqlConnectionString(
          `mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=${invalid}`,
        ),
      Error,
    );
    assertStringIncludes(err.message, 'allowPublicKeyRetrieval');
    assertStringIncludes(err.message, '"true", "false", "1", or "0"');
  }
});

Deno.test('getMysqlConfigFromEnv parses ${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL and rejects invalid values', () => {
  const prefix = 'TESTMYSQL_2736';
  const envKey = `${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL`;
  const keys = [
    `${prefix}_HOST`,
    `${prefix}_PORT`,
    `${prefix}_DATABASE`,
    `${prefix}_USER`,
    `${prefix}_PASSWORD`,
    `${prefix}_SSL`,
    envKey,
  ];
  const previous = new Map<string, string | undefined>(keys.map((k) => [k, Deno.env.get(k)]));

  try {
    Deno.env.set(`${prefix}_HOST`, 'db.internal');
    Deno.env.set(`${prefix}_PORT`, '3307');
    Deno.env.set(`${prefix}_DATABASE`, 'appdb');
    Deno.env.set(`${prefix}_USER`, 'appuser');
    Deno.env.set(`${prefix}_PASSWORD`, 'pass');
    Deno.env.delete(`${prefix}_SSL`);
    Deno.env.delete(envKey);

    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, undefined);

    Deno.env.set(envKey, 'false');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, false);

    Deno.env.set(envKey, 'true');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, true);

    Deno.env.set(envKey, '0');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, false);

    Deno.env.set(envKey, ' 1 ');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, true);

    Deno.env.set(envKey, 'FALSE');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, false);

    for (const invalid of ['maybe', 'no', '']) {
      Deno.env.set(envKey, invalid);
      const err = assertThrows(() => getMysqlConfigFromEnv(prefix), Error);
      assertStringIncludes(err.message, envKey);
      assertStringIncludes(err.message, '"true", "false", "1", or "0"');
    }
  } finally {
    for (const [k, v] of previous) {
      if (v === undefined) {
        Deno.env.delete(k);
      } else {
        Deno.env.set(k, v);
      }
    }
  }
});

Deno.test('buildMysqlConnectionString serializes allowPublicKeyRetrieval when specified', () => {
  assertEquals(
    buildMysqlConnectionString({
      hostname: 'localhost',
      port: 3306,
      db: 'app',
      username: 'root',
      allowPublicKeyRetrieval: false,
    }),
    'mysql://root@localhost:3306/app?allowPublicKeyRetrieval=false',
  );
  assertEquals(
    buildMysqlConnectionString({
      hostname: 'localhost',
      port: 3306,
      db: 'app',
      username: 'root',
      ssl: true,
      allowPublicKeyRetrieval: true,
    }),
    'mysql://root@localhost:3306/app?ssl=true&allowPublicKeyRetrieval=true',
  );
});
