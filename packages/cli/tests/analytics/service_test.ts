import { assertEquals, assertMatch } from '@std/assert';
import { join } from '@std/path';
import { renderService } from './rendered-analytics.ts';

Deno.test('rendered analytics service passes type checking and all domain, application and access tests', async () => {
  await using analytics = await renderService();
  const serviceSrc = join(analytics.root, 'services/analytics/src');

  const check = await new Deno.Command(Deno.execPath(), {
    args: [
      'check',
      '--no-lock',
      '--config',
      analytics.configPath,
      join(serviceSrc, 'service.ts'),
      join(serviceSrc, 'access_test.ts'),
      join(serviceSrc, 'domain/visitor_test.ts'),
      join(serviceSrc, 'domain/address_test.ts'),
      join(serviceSrc, 'domain/user-agent_test.ts'),
      join(serviceSrc, 'domain/visits_test.ts'),
      join(serviceSrc, 'domain/report_test.ts'),
      join(serviceSrc, 'domain/funnel_test.ts'),
      join(serviceSrc, 'application/intake_test.ts'),
      join(serviceSrc, 'application/totals_test.ts'),
      join(serviceSrc, 'application/workspaces_test.ts'),
      join(serviceSrc, 'application/sites_test.ts'),
      join(serviceSrc, 'application/reports_test.ts'),
    ],
    cwd: analytics.root,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
    env: { NO_COLOR: '1' },
  }).output();
  const checkOutput = new TextDecoder().decode(check.stdout) +
    new TextDecoder().decode(check.stderr);
  assertEquals(check.code, 0, checkOutput);

  const test = await new Deno.Command(Deno.execPath(), {
    args: ['test', '-A', '--no-lock', '--config', analytics.configPath, serviceSrc],
    cwd: analytics.root,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
    env: { NO_COLOR: '1' },
  }).output();
  const testOutput = new TextDecoder().decode(test.stdout) + new TextDecoder().decode(test.stderr);
  assertEquals(test.code, 0, testOutput);
  assertMatch(testOutput, /\b[1-9]\d* passed/);
});
