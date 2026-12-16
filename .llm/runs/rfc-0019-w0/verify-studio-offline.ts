import { dir, hashFile, run, sha } from './evidence.ts';
import { strict as assert } from 'node:assert';
const engines = ['postgres', 'mysql', 'mssql', 'sqlite'];
type Observation = {
  tool: string;
  status: number;
  readyMs: number | null;
  schema: boolean;
  read: boolean;
  requests: { blocked: boolean; ui: boolean }[];
  server: { blocked: boolean }[];
  bound: boolean;
  assets: string | null;
  lock: string;
};
type Build = { runner: string; image: string; engine: string; build: string[] };
type Row = Build & Partial<Observation> & {
  tool: string;
  args: string[];
  exit: number;
  diagnostic?: string;
};
type Result = { rows: Row[]; postgres: string; disabled: string[] };
type Invoke = (args: string[]) => { exit: number; stdout: string; stderr: string };
const context = dir + '/fixtures/studio';
function buildArgs(engine: string, runner: string) {
  return [
    'build',
    '--build-arg',
    'RUNNER=' + runner,
    '--build-arg',
    'ENGINE=' + engine,
    '-t',
    'rfc0019-studio-' + engine,
    context,
  ];
}
function passed(x: Row) {
  return x.exit === 0 && x.status === 200 && typeof x.readyMs === 'number' && x.readyMs > 0 &&
    x.readyMs <= 5000 &&
    x.schema === true && x.read === true && x.requests?.some((r) => r.ui === true) &&
    Array.isArray(x.server) && (x.engine === 'sqlite' ? x.bound === true : x.server.length > 0) &&
    [...x.requests, ...x.server].every((r) => r.blocked === false);
}
function selection(rows: Row[]) {
  const failed = rows.slice(0, 4).filter((r) => !passed(r));
  return {
    postgres: failed.length ? 'pgweb' : 'studio',
    disabled: failed.map((r) => r.engine).filter((e) => e !== 'postgres'),
  };
}
export function validate(result: Result): void {
  const { rows, postgres, disabled } = result;
  assert.deepEqual({ postgres, disabled }, selection(rows));
  assert.equal(rows.length, postgres === 'pgweb' ? 5 : 4);
  for (const [i, x] of rows.entries()) {
    const pg = i === 4;
    assert.equal(x.engine, pg ? 'postgres' : engines[i]);
    assert.equal(x.tool, pg ? 'pgweb' : 'studio');
    assert.match(x.runner, /^\S+@sha256:[a-f0-9]{64}$/);
    assert.match(x.image, /^sha256:[a-f0-9]{64}$/);
    assert(new Set(x.image.slice(7)).size > 1);
    assert.deepEqual(x.build, buildArgs(x.engine, x.runner));
    assert.deepEqual(x.args, ['run', '--rm', '--network', 'none', x.image, ...pg ? ['pgweb'] : []]);
    if (pg) {
      assert.equal(x.image, rows[0].image);
      assert.equal(x.runner, rows[0].runner);
      assert(passed(x), 'offline pgweb read failed');
    }
    if (x.exit !== 0) {
      assert(Number.isSafeInteger(x.exit) && x.exit > 0);
      assert.match(x.diagnostic!, /^[0-9a-f]{64}$/);
      continue;
    }
    assert.equal(x.lock, hashFile(context + '/package-lock.json'));
    if (pg) assert.equal(x.assets, null);
    else {
      assert.match(x.assets!, /^[0-9a-f]{64}$/);
      assert(new Set(x.assets!).size > 1);
    }
    assert(Array.isArray(x.requests) && x.requests.length && Array.isArray(x.server));
  }
}
export function matrix(runners: string[], invoke: Invoke): Result {
  assert(
    runners.length === 4 &&
      runners.every((image) => image && /^\S+@sha256:[a-f0-9]{64}$/.test(image)),
    'Supply all four digest-pinned W0 runner images',
  );
  const checked = (args: string[]) => {
    const result = invoke(args);
    assert.equal(result.exit, 0, 'image build or inspection failed');
    return result.stdout;
  };
  function observe({ engine, runner, image, build }: Build, tool: string): Row {
    const args = ['run', '--rm', '--network', 'none', image, ...tool === 'pgweb' ? ['pgweb'] : []];
    const { exit, stdout, stderr } = invoke(args);
    const metadata = { engine, runner, image, build, args, exit, tool };
    if (exit !== 0) return { ...metadata, diagnostic: sha(JSON.stringify([stdout, stderr])) };
    const data = JSON.parse(stdout.split('\n').at(-1)!);
    assert.equal(data.tool, tool);
    assert.equal(data.engine, engine);
    return { ...data, ...metadata };
  }
  const rows = engines.map((engine, i) => {
    const runner = runners[i];
    const build = buildArgs(engine, runner);
    checked(build);
    const image = checked(['image', 'inspect', '--format', '{{.Id}}', 'rfc0019-studio-' + engine]);
    assert.match(image, /^sha256:[a-f0-9]{64}$/);
    return observe({ engine, runner, image, build }, 'studio');
  });
  const decision = selection(rows);
  if (decision.postgres === 'pgweb') rows.push(observe(rows[0], 'pgweb'));
  return { rows, ...decision };
}
if (import.meta.main) {
  const result = matrix(
    engines.map((e) => Deno.env.get('W0_' + e.toUpperCase()) ?? ''),
    (args) => run('docker', args),
  );
  console.log(JSON.stringify(result));
  validate(result);
}
