import { assert, assertEquals, assertThrows } from '@std/assert';
import { normalizeMysqlConnectionString as mysql } from '../connection-strings/mysql.ts';
import { normalizeMssqlConnectionString as mssql } from '../connection-strings/mssql.ts';
import { normalizePostgresConnectionString as postgres } from '../connection-strings/postgres.ts';

Deno.test('all three normalizers preserve quoted delimiters, escapes and spaces', () => {
  const input = 'Host=db;Port=6080;Username="app""name";Password=\' s;=a\'\'b \';Database="my;db";';
  const common = { database: 'my;db', port: 6080, user: 'app"name', password: " s;=a'b " };
  assertEquals(mysql(input), { ...common, host: 'db' });
  assertEquals(mssql(input), {
    ...common,
    server: 'db',
    options: { encrypt: true, trustServerCertificate: false },
  });
  assertEquals(postgres(input), 'postgres://app%22name:%20s%3B%3Da%27b%20@db:6080/my%3Bdb');
});

Deno.test('SQL Server separates the server port and TLS settings', () => {
  assertEquals(
    mssql(
      'Server=tcp:localhost,51433;User Id=sa;Password="a;b";TrustServerCertificate=True;Initial Catalog=app',
    ),
    {
      server: 'localhost',
      port: 51433,
      user: 'sa',
      password: 'a;b',
      database: 'app',
      options: { encrypt: true, trustServerCertificate: true },
    },
  );
  const parsed = mssql(
    'Data Source=[::1];UID=app;PWD=;Database=app; Encrypt=No; Trust Server Certificate=False;',
  );
  assertEquals([parsed.server, parsed.port, parsed.password], ['::1', 1433, '']);
  assertEquals(parsed.options, { encrypt: false, trustServerCertificate: false });
});

const basic = 'Server=db;Database=app;User ID=app;Password=secret-sentinel';
Deno.test('MySQL carries explicit TLS modes through to the adapter', () => {
  assertEquals(mysql(basic), {
    host: 'db',
    database: 'app',
    user: 'app',
    password: 'secret-sentinel',
    port: 3306,
  });
  for (
    const [mode, expected] of Object.entries({
      Disabled: 'disabled',
      None: 'disabled',
      Preferred: 'preferred',
      Required: 'required',
      VerifyCA: 'verify-ca',
      VerifyFull: 'verify-full',
    })
  ) assertEquals(mysql(basic + ';Ssl Mode=' + mode).sslMode, expected);
  assertEquals(mysql('Host=::1;Database=app;UID=app;Pwd=a=b').host, '::1');
});

function refuses(parser: (value: string) => unknown, input: string): void {
  const error = assertThrows(() => parser(input), Error);
  for (const detail of [error.message, error.stack, JSON.stringify(error), String(error.cause)]) {
    assert(!detail?.includes('secret-sentinel'));
  }
}

Deno.test('all three parsers reject broken quoting, duplicates and malformed ports safely', () => {
  for (const parser of [mysql, mssql, postgres]) {
    for (
      const input of [
        'Server=x;Password="secret-sentinel',
        'Server=x;Password="secret-sentinel"junk',
        basic + ';PWD=secret-sentinel',
        basic + ';username=other',
        basic + ';HOST=other',
        basic + ';unknown=secret-sentinel',
        basic + ';Port=5432junk',
        basic + ';Port=0',
        basic + ';Port=65536',
        basic + ';Port=+1',
        basic + ';Port=',
        basic + ';bad',
        basic + '\0',
        basic + '\ud800',
      ]
    ) refuses(parser, input);
  }
});

Deno.test('new parsers refuse incomplete settings, invalid hosts and unsafe translations', () => {
  for (const parser of [mysql, mssql]) {
    for (
      const input of [
        '',
        ';;;',
        'Server=x;Database=d;Uid=u',
        'Server=x;Database=d;Pwd=secret-sentinel',
        'Server=x;Uid=u;Pwd=secret-sentinel',
        'Database=d;Uid=u;Pwd=secret-sentinel',
        ...[
          '',
          'host/db',
          'host?opt=true',
          '[::g]',
          'a@host',
          'a:xyz',
          'host:1234',
          'a..b',
          'a,b,c',
        ].map((server) => basic.replace('Server=db', 'Server=' + server)),
        basic + ';Port=2;port=3',
        basic + ';__proto__=secret-sentinel',
        basic + ';Database=second',
      ]
    ) refuses(parser, input);
  }
  for (
    const suffix of [
      ';Encrypt=true',
      ';SslMode=bogus',
      ';SslMode=Required;SSL Mode=None',
      ';Data Source=x',
    ]
  ) refuses(mysql, basic + suffix);
  for (
    const suffix of [
      ';Data Source=db',
      ';Initial Catalog=app',
      ';Integrated Security=yes',
      ';TrustServerCertificate=True;Trust Server Certificate=no',
      ';Encrypt=sometimes',
      ';TrustServerCertificate=',
      ';SslMode=Preferred',
    ]
  ) refuses(mssql, basic + suffix);
  for (const server of ['tcp:db,1433,1433', 'db,', 'db,not-a-port', 'db,1433;Port=1433', 'db,0']) {
    refuses(mssql, basic.replace('Server=db', 'Server=' + server));
  }
});
