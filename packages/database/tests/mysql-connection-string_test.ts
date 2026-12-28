import { assertEquals, assertThrows } from '@std/assert';
import {
  AdoNetConnectionStringSyntaxError,
  normalizeMysqlConnectionString,
} from '../connection-strings/mysql.ts';

Deno.test('normalizeMysqlConnectionString parses host, default port, credentials and TLS modes', () => {
  assertEquals(
    normalizeMysqlConnectionString('Server=db.local;Database=netscript;UID=app;Pwd=secret'),
    {
      host: 'db.local',
      port: 3306,
      database: 'netscript',
      user: 'app',
      password: 'secret',
    },
  );

  assertEquals(
    normalizeMysqlConnectionString(
      'Host=db.internal;Port=3307;Database=appdb;User ID=appuser;Password="a;""b=c";SslMode=VerifyFull',
    ),
    {
      host: 'db.internal',
      port: 3307,
      database: 'appdb',
      user: 'appuser',
      password: 'a;"b=c',
      sslMode: 'verify-full',
    },
  );

  for (
    const [raw, expected] of [
      ['Disabled', 'disabled'],
      ['None', 'disabled'],
      ['Preferred', 'preferred'],
      ['Required', 'required'],
      ['VerifyCA', 'verify-ca'],
      ['VerifyFull', 'verify-full'],
    ] as const
  ) {
    assertEquals(
      normalizeMysqlConnectionString(
        `Server=db;Database=shop;UID=app;Pwd=secret;Ssl Mode=${raw}`,
      ).sslMode,
      expected,
    );
  }
});

Deno.test('normalizeMysqlConnectionString rejects invalid ports, TLS modes, duplicate keys and secret leaks', () => {
  for (
    const bad of [
      'Server=db;Port=0;Database=shop;UID=app;Pwd=super-secret',
      'Server=db;Port=70000;Database=shop;UID=app;Pwd=super-secret',
      'Server=db;Database=shop;UID=app;Pwd=super-secret;SslMode=Allow',
      'Server=db;Host=other;Database=shop;UID=app;Pwd=super-secret',
      'Server=db;Database=shop;UID=app',
      'Server=db;Database=shop;UID=app;Pwd="unterminated-secret',
    ]
  ) {
    const error = assertThrows(
      () => normalizeMysqlConnectionString(bad),
      AdoNetConnectionStringSyntaxError,
    );
    assertEquals(error.message.includes('super-secret'), false);
    assertEquals(error.message.includes('unterminated-secret'), false);
  }
});
