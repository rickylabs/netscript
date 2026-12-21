import { dir, hashFile, run } from './evidence.ts';
import { strict as assert } from 'node:assert';
import { announcement, unsupported } from './fixtures/studio/policy.mjs';
const engines = ['postgres', 'mysql', 'mssql', 'sqlite'];
const ports: Record<string, number> = { postgres: 5432, mysql: 3306, mssql: 1433 };
type Observation = {
  launched: boolean;
  challenge: string;
  mysql2?: string;
  observed: string | null;
  tool: string;
  status: number;
  readyMs: number | null;
  schema: boolean;
  read: boolean;
  requests: { host: string; port: number; blocked: boolean; ui: boolean }[];
  server: { call: string; port: number; blocked: boolean }[];
  bound: boolean;
  assets: string | null;
  unavailable?: {
    version: string;
    html: string[];
    reason: 'hosted-ui' | 'unsupported-dialect';
    message: string;
    exit: number | null;
  };
  lock: string;
};
type Build = { runner: string; image: string; engine: string; build: string[] };
type Row = Build & Observation & {
  args: string[];
  exit: number;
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
// Only a completed, instrumented trial can qualify a lane or select the fallback.
// A failed container, missing browser, missing trace or bad seed leaves the matrix incomplete.
function observed(x: Row) {
  assert.equal(x.exit, 0, 'incomplete offline fixture');
  assert.equal(x.launched, true, 'tracer did not observe tool launch');
  assert.match(x.challenge, /^[a-f0-9]{64}$/);
  assert.equal(x.mysql2, x.engine === 'mysql' ? x.challenge : undefined, 'mysql2 fixture read');
  assert.equal(typeof x.bound, 'boolean');
  assert.equal(typeof x.read, 'boolean');
  assert.equal(typeof x.schema, 'boolean');
  assert(Number.isInteger(x.status) && (x.status === 0 || (x.status >= 100 && x.status <= 599)));
  assert(x.readyMs === null || (Number.isFinite(x.readyMs) && x.readyMs > 0 && x.status === 200));
  assert(!x.schema || x.readyMs !== null);
  assert(!x.read || x.schema);
  assert.equal(x.observed, x.read ? x.challenge : null, 'fixture row mismatch');
  assert(Array.isArray(x.server));
  for (const event of x.server) {
    assert.equal(typeof event.blocked, 'boolean');
    assert(['connect', 'sendto', 'sendmsg', 'bind'].includes(event.call));
    assert(Number.isInteger(event.port) && event.port >= 0 && event.port <= 65535);
  }
  if (x.unavailable !== undefined) {
    assert.equal(x.tool, 'studio');
    assert.equal(x.assets, null);
    assert.equal(x.status, 0);
    assert.equal(x.read, false);
    const sqlServer = x.engine === 'mssql';
    assert.deepEqual(x.unavailable, {
      version: '1.0.0-rc.6',
      html: [],
      reason: sqlServer ? 'unsupported-dialect' : 'hosted-ui',
      message: sqlServer ? unsupported : announcement,
      exit: sqlServer ? 1 : null,
    });
    assert.equal(x.bound, !sqlServer);
    if (sqlServer) assert.deepEqual(x.server, []);
    assert.deepEqual(
      x.requests,
      sqlServer ? [] : [
        { host: 'local.drizzle.studio', port: 443, blocked: true, ui: true },
      ],
    );
    return;
  }
  const uiPort = x.tool === 'pgweb' ? 8081 : 4984;
  assert(Array.isArray(x.requests) && x.requests.some((r) => r.ui === true));
  for (const request of x.requests) {
    assert.equal(typeof request.ui, 'boolean');
    assert.equal(typeof request.blocked, 'boolean');
    assert.equal(typeof request.host, 'string');
    assert(Number.isInteger(request.port) && request.port >= 0 && request.port <= 65535);
    if (request.ui) {
      assert.equal(request.host, '127.0.0.1');
      assert.equal(request.port, uiPort);
      assert.equal(request.blocked, false);
    }
    if (!request.blocked) assert(['127.0.0.1', 'localhost', '[::1]'].includes(request.host));
  }
  if (x.read) {
    assert(x.bound, 'missing tool listener');
    if (x.engine !== 'sqlite') {
      assert(
        x.server.some((r) => r.call === 'connect' && r.port === ports[x.engine] && !r.blocked),
        'missing loopback database connection',
      );
    }
  }
}
function passed(x: Row) {
  return x.read && x.readyMs !== null && x.readyMs <= 5000 &&
    [...x.requests, ...x.server].every((r) => !r.blocked);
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
  assert(Array.isArray(rows));
  for (const row of rows) observed(row);
  assert.equal(new Set(rows.map((r) => r.challenge)).size, rows.length, 'replayed fixture row');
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
    assert.equal(x.lock, hashFile(context + '/package-lock.json'));
    if (pg || x.unavailable) assert.equal(x.assets, null);
    else {
      assert.match(x.assets!, /^[0-9a-f]{64}$/);
      assert(new Set(x.assets!).size > 1);
    }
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
    const { exit, stdout } = invoke(args);
    assert.equal(exit, 0, engine + ' ' + tool + ' offline fixture failed');
    const metadata = { engine, runner, image, build, args, exit, tool };
    const data = JSON.parse(stdout.trimEnd().split('\n').at(-1)!);
    assert.equal(data.tool, tool);
    assert.equal(data.engine, engine);
    const row = { ...data, ...metadata };
    observed(row);
    return row;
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
  const result = { rows, ...decision };
  validate(result);
  return result;
}
if (import.meta.main) {
  const result = matrix(
    engines.map((e) => Deno.env.get('W0_' + e.toUpperCase()) ?? ''),
    (args) => run('docker', args),
  );
  console.log(JSON.stringify(result));
}
