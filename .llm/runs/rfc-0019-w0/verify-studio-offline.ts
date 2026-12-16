import { checked, dir, run } from './evidence.ts';
import { strict as assert } from 'node:assert';
const engines = ['postgres', 'mysql', 'mssql', 'sqlite'];
const runners = engines.map((engine) => Deno.env.get('W0_' + engine.toUpperCase()));
assert(
  runners.every((image) => image && /^\S+@sha256:[a-f0-9]{64}$/.test(image)),
  'Supply all four digest-pinned W0 runner images',
);
type Row = {
  args: string[];
  engine: string;
  status: number;
  readyMs: number;
  schema: boolean;
  read: boolean;
  requests: { blocked: boolean }[];
  server: { blocked: boolean }[];
};
const rows: Row[] = [];
for (const [i, engine] of engines.entries()) {
  const name = 'rfc0019-studio-' + engine;
  const build = [
    'build',
    '--build-arg',
    'RUNNER=' + runners[i],
    '--build-arg',
    'ENGINE=' + engine,
    '-t',
    name,
    dir + '/fixtures/studio',
  ];
  checked('docker', build);
  const image = checked('docker', ['image', 'inspect', '--format', '{{.Id}}', name]);
  const args = ['run', '--rm', '--network', 'none', image];
  const { exit, stdout } = run('docker', args);
  assert.equal(exit, 0);
  rows.push({
    engine,
    runner: runners[i],
    image,
    build,
    args,
    exit,
    ...JSON.parse(stdout.split('\n').at(-1)!),
  });
}
function passed(x: typeof rows[number]) {
  return x.status === 200 && x.readyMs > 0 && x.readyMs <= 5000 && x.schema && x.read &&
    x.requests.length && x.server.length &&
    [...x.requests, ...x.server].every((r) => r.blocked === false);
}
const all = rows.every(passed);
if (!all) {
  const pg = rows[0];
  const args = [...pg.args, 'pgweb'];
  const { exit, stdout } = run('docker', args);
  assert.equal(exit, 0);
  rows.push({ ...pg, args, exit, ...JSON.parse(stdout.split('\n').at(-1)!) });
}
console.log(
  JSON.stringify({
    rows,
    postgres: all ? 'studio' : 'pgweb',
    disabled: rows.slice(1, 4).filter((x) => !passed(x)).map((x) => x.engine),
  }),
);
if (!all && !passed(rows[4])) Deno.exitCode = 1;
