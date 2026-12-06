import { assertEquals } from '@std/assert';
import {
  buildMysqlConnectionString,
  getMysqlConfigFromEnv,
  parseMysqlConnectionString,
} from '../adapters/mysql.adapter.ts';

Deno.test('parseMysqlConnectionString parses allowPublicKeyRetrieval=true|false', () => {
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

  const caseInsensitive = parseMysqlConnectionString(
    'mysql://app:secret@db.local:3306/netscript?allowPublicKeyRetrieval=FALSE&poolSize=8&timeout=5000',
  );
  assertEquals(caseInsensitive.allowPublicKeyRetrieval, false);
  assertEquals(caseInsensitive.poolSize, 8);
  assertEquals(caseInsensitive.timeout, 5000);
});

Deno.test('getMysqlConfigFromEnv reads ${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL', () => {
  const prefix = 'TESTMYSQL_2736';
  const keys = [
    `${prefix}_HOST`,
    `${prefix}_PORT`,
    `${prefix}_DATABASE`,
    `${prefix}_USER`,
    `${prefix}_PASSWORD`,
    `${prefix}_SSL`,
    `${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL`,
  ];
  const previous = new Map<string, string | undefined>(keys.map((k) => [k, Deno.env.get(k)]));

  try {
    Deno.env.set(`${prefix}_HOST`, 'db.internal');
    Deno.env.set(`${prefix}_PORT`, '3307');
    Deno.env.set(`${prefix}_DATABASE`, 'appdb');
    Deno.env.set(`${prefix}_USER`, 'appuser');
    Deno.env.set(`${prefix}_PASSWORD`, 'pass');
    Deno.env.delete(`${prefix}_SSL`);
    Deno.env.delete(`${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL`);

    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, undefined);

    Deno.env.set(`${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL`, 'false');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, false);

    Deno.env.set(`${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL`, 'true');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, true);

    Deno.env.set(`${prefix}_ALLOW_PUBLIC_KEY_RETRIEVAL`, 'FALSE');
    assertEquals(getMysqlConfigFromEnv(prefix)?.allowPublicKeyRetrieval, false);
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
