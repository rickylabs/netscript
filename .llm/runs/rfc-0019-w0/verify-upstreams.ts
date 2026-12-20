import { strict as assert } from 'node:assert';
import { base, checked, dir, hashFile, pinnedMain, run } from './evidence.ts';
import { git } from './provenance.ts';
import { guarded, recovery } from './baseline.ts';
import { inspect } from './companion.ts';
import { inFixture } from './fixture.ts';
const head = git('rev-parse', 'HEAD');
const main = git('rev-parse', 'origin/main');
assert.equal(git('rev-parse', pinnedMain + '^{commit}'), pinnedMain);
git('merge-base', '--is-ancestor', base, head);
const root = Deno.env.get('W0_COMPANION');
assert(root, 'W0_COMPANION must point to a read-only companion checkout');
// Inspect Git paths at both pinned commits. Local screening is optional and supplies
// no accepted inputs. A recovered or regenerated Lane 8 result goes through recovery().
const archive = inspect(root, undefined, Deno.env.get('W0_CHECK_CONTEXT') === '1');
const config = dir + '/fixtures';
const registry = ['drizzle-*', 'effect', '@effect/sql-pg', '@tursodatabase/database'].flatMap(
  (pattern) => {
    const output = checked('deno', [
      'run',
      '--no-lock',
      '--allow-read',
      '--allow-net',
      Deno.cwd() + '/.llm/tools/deps/latest.ts',
      '--filter',
      pattern,
    ], config);
    return JSON.parse(output).entries;
  },
);
assert.equal(registry.length, 6);
assert(registry.every((e) => e.latestStable && !e.error));
const ga = ['drizzle-orm', 'drizzle-kit'].map((name) => {
  const { argv, exit, stderr } = run('deno', [
    'info',
    '--no-lock',
    '--no-config',
    'npm:' + name + '@1.0.0',
  ]);
  assert.equal(exit, 1, 'GA changed. Repeat GA gates and review the pinned preview.');
  if (exit) {
    assert(stderr.includes(`Could not find npm package '${name}' matching '1.0.0'.`), stderr);
  }
  return { argv, exit, stderr };
});
const scratch = Deno.makeTempDirSync();
// The Turso client loads a native addon from the isolated fixture on this mount.
function executableTemp() {
  if (Deno.build.os !== 'linux') return;
  const test = scratch + '/exec-check';
  Deno.writeTextFileSync(test, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  try {
    assert(new Deno.Command(test).outputSync().success);
  } catch (cause) {
    throw new Error(
      'Turso needs executable temporary storage. Set TMPDIR to an executable mount for upstreams.',
      { cause },
    );
  } finally {
    Deno.removeSync(test);
  }
}
function restore() {
  for (const path of ['aspire.config.json', 'apphost.mts', 'package.json']) {
    Deno.copyFileSync(
      config + '/upstreams/' + (path === 'package.json' ? 'package.fixture.json' : path),
      scratch + '/' + path,
    );
  }
  const version = '17.0.2';
  const toolchain = Deno.readTextFileSync('.github/toolchain.env').split(/\r?\n/);
  const settings = JSON.parse(Deno.readTextFileSync(scratch + '/aspire.config.json'));
  for (const pin of ['CLI', 'SDK']) {
    assert(toolchain.includes('NETSCRIPT_ASPIRE_' + pin + '_VERSION=' + version));
  }
  assert.equal(settings.sdk.version, version);
  const cli = checked('aspire', ['--version']);
  assert.equal(
    cli.split('+')[0],
    version,
    'Use Aspire CLI ' + version + ' from .github/toolchain.env',
  );
  const result = run('aspire', ['restore', '--non-interactive', '--nologo'], scratch);
  assert.equal(result.exit, 0, result.stderr);
  const path = scratch + '/.aspire/modules/aspire.mts';
  const signatures = Deno.readTextFileSync(path).split('\n').map((l) => l.trim()).filter((l) =>
    /^(withArgs\(args: string\[\]\)|withPgWeb\(options\?: WithPgWebOptions\)): PostgresServerResourcePromise;/
      .test(l)
  );
  const packages = scratch + '/.aspire/integrations/package-restore/';
  const [entry] = Deno.readDirSync(packages);
  const assets =
    JSON.parse(Deno.readTextFileSync(packages + entry.name + '/obj/project.assets.json')).libraries;
  const integrations = Object.fromEntries(
    ['PostgreSQL', 'MySql', 'SqlServer', 'JavaScript'].map((name) => {
      const id = 'Aspire.Hosting.' + name;
      assert.equal(settings.packages[id], version);
      const key = id + '/' + version;
      assert(assets[key]?.sha512, key);
      return [key, assets[key].sha512];
    }),
  );
  assert.equal(new Set(signatures).size, 2);
  return {
    cli,
    version,
    integrations,
    argv: result.argv,
    exit: result.exit,
    signatures: [...new Set(signatures)],
    sdkSha256: hashFile(path),
  };
}
let aspire;
try {
  executableTemp();
  aspire = restore();
} finally {
  Deno.removeSync(scratch, { recursive: true });
}
const wal = await inFixture((cwd) =>
  run('deno', ['run', '--frozen', '-A', 'upstreams/wal.ts'], cwd)
);
assert.equal(wal.exit, 0, wal.stderr);
const raw = JSON.parse(wal.stdout.split('\n').at(-1)!);
const local = await inFixture((cwd) =>
  run('deno', ['run', '--frozen', '-A', 'upstreams/local.ts'], cwd)
);
assert.equal(local.exit, 0, local.stderr);
const filters = await inFixture((cwd) =>
  run('deno', ['run', '--frozen', '-A', 'upstreams/kit-filters.ts'], cwd)
);
assert.equal(filters.exit, 0, filters.stderr);
const store = Deno.env.get('W0_PRIVATE');
const baseline = Deno.env.get('W0_BASELINE');
const source = Deno.env.get('W0_SOURCE');
assert(!baseline || store, 'baseline requires private store');
assert(!source || store, 'source requires private store');
if (store && baseline) guarded(store, baseline);
const verifiedSource = store && source ? recovery(store, source, root) : undefined;
console.log(
  JSON.stringify({
    verifiedSource,
    baseline,
    head,
    tree: git('rev-parse', 'HEAD^{tree}'),
    base,
    main,
    pinnedMain,
    archive,
    aspire,
    ga,
    registry,
    filters: { argv: filters.argv, exit: filters.exit, ...JSON.parse(filters.stdout) },
    wal: { argv: wal.argv, exit: wal.exit, raw },
    local: { argv: local.argv, exit: local.exit, rows: JSON.parse(local.stdout) },
  }),
);
// A local snapshot alone never authenticates the original or supplies the guarded runs.
if (!verifiedSource || !store || !baseline) Deno.exitCode = 1;
