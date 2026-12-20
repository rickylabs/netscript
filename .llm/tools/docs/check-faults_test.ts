import { assert, assertEquals } from '@std/assert';
import { join } from '@std/path';
import { loadHardQuestions } from '../../../packages/mcp/benchmarks/hard-questions.ts';
import { faultNames, FAULTS_DIR, normalizeOutput } from './check-faults.ts';
import { isolatedShellEnv, listFiles } from './example-workspace.ts';

Deno.test('the output of a fault has nothing that depends on the computer or the moment', () => {
  const project = '/work/repository/.llm/tmp/docs-example-1/my-app';
  assertEquals(
    normalizeOutput(
      [
        '\x1b[31merror\x1b[0m: in file://' + project + '/main.ts',
        '    throw new Error()',
        '          ^',
        '    at file://' + project + '/main.ts:1:1',
        'saved /home/somebody/.cache at 2026-01-02T03:04:05.678Z',
        'id 0f8fad5b-d9cb-469f-a165-70867728950e',
        'AddrInUse: Address already in use (os error 98)',
        'Download https://jsr.io/@std/path',
      ].join('\n'),
      project,
      '/home/somebody',
    ),
    'error: in <project>/main.ts\nsaved <home>/.cache at <time>\nid <id>\nAddrInUse: Address already in use (os error <errno>)\n',
  );
});

Deno.test('fault output keeps registry failures alongside other plugin diagnostics', () => {
  const check = 'Generator-selected runtime registry matches source';
  const healthy = `workspace\thealthy\t${check}\tVerified triggers`;
  const error = `workspace\terror\t${check}\tMissing worker job`;
  const warning = 'workspace\twarning\tPlugin configuration';
  assertEquals(
    normalizeOutput([healthy, error, warning].join('\n'), '/app'),
    `${error}\n${warning}\n`,
  );
});

Deno.test('isolatedShellEnv strips ambient PostgreSQL, Redis and Aspire service-discovery variables', () => {
  const env = isolatedShellEnv({
    PATH: '/usr/bin',
    HOME: '/home/dev',
    DENO_DIR: '/cache/deno',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/prod',
    POSTGRES_URL: 'postgres://localhost/db',
    PGHOST: 'db.internal',
    REDIS_URL: 'redis://localhost:6379',
    services__db__postgres__0: 'postgres://localhost:5432/app',
  });
  assertEquals(env.PATH, '/usr/bin');
  assertEquals(env.HOME, '/home/dev');
  assertEquals(env.DENO_DIR, '/cache/deno');
  assert(env.NETSCRIPT_CLI.endsWith('netscript-dev.ts'));
  for (
    const forbidden of [
      'DATABASE_URL',
      'POSTGRES_URL',
      'PGHOST',
      'REDIS_URL',
      'services__db__postgres__0',
    ]
  ) {
    assertEquals(env[forbidden], undefined, `${forbidden} must not leak into fault runs`);
  }
});

Deno.test('each fault question has a folder, and the recorded files have no path of a computer', async () => {
  const path = new URL('../../../packages/mcp/benchmarks/questions/hard.json', import.meta.url);
  const questions = await loadHardQuestions(path.pathname);
  assertEquals(questions.flatMap((q) => q.fault ?? []).sort(), await faultNames());
  for (const file of await listFiles(FAULTS_DIR)) {
    const text = await Deno.readTextFile(join(FAULTS_DIR, file));
    assert(!/\/(?:home|Users|root|tmp)\/|[A-Z]:\\|\d{4}-\d\d-\d\dT/.test(text), file);
  }
});
