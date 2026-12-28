import { assertEquals } from '@std/assert';
import { isDevelopmentRun } from '../../config.ts';

const FIXTURE = new URL('../_fixtures/development-run.ts', import.meta.url).href;
const NAMES = [
  'NETSCRIPT_ENV',
  'DENO_ENV',
  'NODE_ENV',
  'ASPIRE_ENVIRONMENT',
  'DOTNET_ENVIRONMENT',
  'ASPNETCORE_ENVIRONMENT',
] as const;
type Environment = Partial<Record<typeof NAMES[number], string>>;

function within(environment: Environment): boolean {
  const before = NAMES.map((name) => [name, Deno.env.get(name)] as const);
  try {
    for (const name of NAMES) {
      const value = environment[name];
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
    return isDevelopmentRun();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

Deno.test('development needs the sign that NetScript sets', () => {
  assertEquals(within({ NETSCRIPT_ENV: 'development' }), true);
  assertEquals(within({ NETSCRIPT_ENV: ' Development ' }), true);
  for (const NETSCRIPT_ENV of [undefined, '', 'production', 'staging', 'dev', 'develop', 'true']) {
    assertEquals(within({ NETSCRIPT_ENV }), false, String(NETSCRIPT_ENV));
  }
  // What a host calls its environment is no sign on its own.
  for (const name of NAMES.slice(1)) assertEquals(within({ [name]: 'development' }), false, name);
});

Deno.test('any other name of the environment turns development off', () => {
  for (const name of NAMES.slice(1)) {
    for (const value of ['production', 'Production', 'staging', 'test', 'preview']) {
      assertEquals(within({ NETSCRIPT_ENV: 'development', [name]: value }), false, name);
    }
    for (const value of ['Development', '']) {
      assertEquals(within({ NETSCRIPT_ENV: 'development', [name]: value }), true, name);
    }
  }
});

Deno.test('a variable that the process may not read turns development off without a prompt', async () => {
  const run = async (...flags: string[]) => {
    const { stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ['run', '--no-lock', ...flags, FIXTURE],
      env: {
        ...Object.fromEntries(NAMES.map((name) => [name, ''])),
        NETSCRIPT_ENV: 'development',
        DENO_ENV: 'development',
      },
    }).output();
    return new TextDecoder().decode(stdout).trim() || new TextDecoder().decode(stderr);
  };
  const results = await Promise.all([
    run('--allow-env'),
    run(),
    run('--allow-env=NETSCRIPT_ENV'),
    run('--allow-env', '--deny-env=DENO_ENV'),
    run('--allow-env', '--ignore-env=DENO_ENV'),
  ]);
  assertEquals(results, ['true', 'false', 'false', 'false', 'false']);
});

Deno.test('a runtime that fails on a variable turns development off', () => {
  const get = Deno.env.get;
  try {
    Deno.env.get = () => {
      throw new Error('unavailable');
    };
    assertEquals(isDevelopmentRun(), false);
  } finally {
    Deno.env.get = get;
  }
});
