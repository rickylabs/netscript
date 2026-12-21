import { fixtures, inFixture, probe } from './fixture.ts';
import { dir, hashFile, run } from './evidence.ts';
import { strict as assert } from 'node:assert';
assert.deepEqual(Deno.args, ['--orm', '1.0.0']);
const resolver = await new Deno.Command(Deno.execPath(), {
  args: ['info', '--no-lock', '--no-config', 'npm:drizzle-orm@1.0.0'],
}).output();
const stderr = new TextDecoder().decode(resolver.stderr);
const refusal = { enabled: false, code: 'db.capability.unsupported', fallback: 'QB/joins' };
if (!resolver.success) {
  if (!stderr.includes("Could not find npm package 'drizzle-orm' matching '1.0.0'.")) {
    throw new Error(stderr);
  }
  await probe('mssql-rqb/compare.ts', ['--compile-only']);
  // GA remains refused. Run the same nested queries on the pinned preview in
  // a separate disposable SQL Server instance with no published ports.
  const runner = Deno.env.get('W0_MSSQL') ?? '';
  assert.match(runner, /^\S+@sha256:[a-f0-9]{64}$/);
  const build = [
    'build',
    '--quiet',
    '--build-arg',
    'RUNNER=' + runner,
    '-f',
    'mssql-rqb/Dockerfile',
    '.',
  ];
  const built = await inFixture((cwd) => run('docker', build, cwd));
  assert.equal(built.exit, 0, 'SQL Server fixture build failed');
  const image = built.stdout;
  assert.match(image, /^sha256:[a-f0-9]{64}$/);
  const args = ['run', '--rm', '--network', 'none', image];
  const live = run('docker', args);
  assert.equal(live.exit, 0, 'SQL Server preview comparison failed');
  const lock = hashFile(dir + '/fixtures/studio/package-lock.json');
  const result = JSON.parse(live.stdout);
  console.log(
    JSON.stringify({
      preview: { runner, build, image, args, lock, exit: live.exit, result },
      orm: '1.0.0',
      resolverExit: resolver.code,
      stderr,
      rc: '1.0.0-rc.6',
      ...refusal,
    }),
  );
} else {
  const dir = await Deno.makeTempDir();
  try {
    for (const name of ['compare.ts', 'relations.sql']) {
      await Deno.copyFile(new URL('mssql-rqb/' + name, fixtures), dir + '/' + name);
    }
    // All three imports resolve against the same GA graph, never the RC import map.
    await Deno.writeTextFile(
      dir + '/deno.json',
      JSON.stringify({
        imports: { 'drizzle-orm': 'npm:drizzle-orm@1.0.0', mssql: 'npm:mssql@12.8.4' },
        nodeModulesDir: 'auto',
      }),
    );
    const run = await new Deno.Command(Deno.execPath(), {
      cwd: dir,
      args: ['run', '-A', 'compare.ts'],
    }).output();
    const result = run.success ? JSON.parse(new TextDecoder().decode(run.stdout)) : null;
    console.log(
      JSON.stringify({
        orm: '1.0.0',
        resolverExit: 0,
        probeExit: run.code,
        result,
        ...(run.success ? { enabled: true } : refusal),
      }),
    );
    if (!run.success) Deno.exitCode = 1;
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
