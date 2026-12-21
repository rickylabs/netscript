import { strict as assert } from 'node:assert';
import { matrix } from './verify-studio-offline.ts';
import { contentType, distribution, studioAssets } from './fixtures/studio/assets.mjs';
import {
  announcement,
  networkEvidence,
  offline,
  ready,
  refusal,
  ui,
  unsupported,
} from './fixtures/studio/policy.mjs';
import { studio } from './thresholds.ts';
import { dir, hashFile, sha } from './evidence.ts';

Deno.test('offline policy logs the actual UI and permits local browser resources', async () => {
  for (
    const uri of [
      'data:image/png;base64,d29ybGQ=',
      'blob:http://127.0.0.1:4984/id',
      ui(false),
      ui(true),
    ]
  ) assert(offline(uri));
  for (
    const uri of [
      'https://cdn.example.org/pixel',
      'wss://tracker.example.org',
      'blob:https://cdn.example.org/id',
      'blob:null/id',
      'file:///etc/passwd',
    ]
  ) assert(!offline(uri));
  const visited: string[] = [];
  const result = await ready(false, () => 100, (url: string) => {
    visited.push(url);
    return url.includes(':4984') ? 503 : 200;
  }, () => false);
  assert.deepEqual(visited, [ui(false)]);
  assert.equal(result.readyMs, null);
});
// Simulate the container contract only. No Docker, browser or engine is invoked.
function simulate(crash = '', exit = 0) {
  const runner = 'linux@sha256:' + 'ab'.repeat(32);
  const image = 'sha256:' + 'cd'.repeat(32);
  const ports: Record<string, number> = { postgres: 5432, mysql: 3306, mssql: 1433 };
  let engine = '';
  return matrix(Array(4).fill(runner), (args) => {
    if (args[0] === 'build') engine = args[4].split('=')[1];
    if (args[0] !== 'run') return { exit: 0, stdout: image, stderr: '' };
    const pgweb = args.at(-1) === 'pgweb';
    if (pgweb) engine = 'postgres';
    const failed = !pgweb && engine === crash;
    const tool = pgweb ? 'pgweb' : 'studio';
    const challenge = sha(engine + tool);
    const data = {
      engine,
      tool,
      challenge,
      mysql2: engine === 'mysql' ? challenge : undefined,
      observed: failed ? null : challenge,
      status: failed ? 0 : 200,
      launched: true,
      bound: !failed,
      schema: !failed,
      read: !failed,
      readyMs: failed ? null : 400,
      requests: [{ host: '127.0.0.1', port: pgweb ? 8081 : 4984, blocked: false, ui: true }],
      server: failed || engine === 'sqlite'
        ? []
        : [{ call: 'connect', port: ports[engine], blocked: false }],
      lock: hashFile(dir + '/fixtures/studio/package-lock.json'),
      assets: pgweb ? null : 'ab'.repeat(32),
    };
    return { exit: failed ? exit : 0, stdout: JSON.stringify(data), stderr: 'not public' };
  });
}
Deno.test('a completed Studio failure selects a separately challenged PgWeb read', () => {
  for (const failure of ['postgres', 'mysql', 'mssql', 'sqlite']) {
    const result = simulate(failure);
    assert.equal(result.postgres, 'pgweb');
    assert.deepEqual(result.disabled, failure === 'postgres' ? [] : [failure]);
    assert.equal(result.rows[4].tool, 'pgweb');
    studio(JSON.stringify(result));
  }
});
Deno.test('a container or fixture failure cannot masquerade as a completed Studio lane', () => {
  for (const exit of [1, 124, 125, 126, 127, 137]) {
    assert.throws(() => simulate('mysql', exit));
  }
  const result = simulate('mysql');
  Object.assign(result.rows[1], { exit: 125, diagnostic: sha('container error') });
  assert.throws(() => studio(JSON.stringify(result)));
});
Deno.test('a read requires the actual browser origin, listener, DB destination and per-run challenge', () => {
  const clean = simulate();
  studio(JSON.stringify(clean));
  for (
    const patch of [
      { launched: false },
      { bound: false },
      { challenge: undefined },
      { observed: null },
      { observed: sha('static row') },
      { requests: [{ host: 'cdn.example.org', port: 4984, blocked: false, ui: true }] },
      { requests: [{ host: '127.0.0.1', port: 8081, blocked: false, ui: true }] },
      { server: [{ call: 'connect', port: 3306, blocked: false }] },
      { server: [{ call: 'sendto', port: 5432, blocked: false }] },
    ]
  ) {
    const result = structuredClone(clean);
    Object.assign(result.rows[0], patch);
    assert.throws(() => studio(JSON.stringify(result)), JSON.stringify(patch));
  }
  for (
    const patch of [
      { launched: false },
      { requests: [] },
      { mysql2: null },
      { mysql2: sha('wrong row') },
      { readyMs: 1, status: 0 },
      { schema: true },
    ]
  ) {
    const result = simulate('mysql');
    Object.assign(result.rows[1], patch);
    assert.throws(() => studio(JSON.stringify(result)), JSON.stringify(patch));
  }
  const result = simulate('mysql');
  Object.assign(result.rows[4], {
    challenge: result.rows[0].challenge,
    observed: result.rows[0].challenge,
  });
  assert.throws(() => studio(JSON.stringify(result)));
});
Deno.test('SQLite listener evidence distinguishes a bind from an outbound call', () => {
  const bind =
    '41 bind(8, {sa_family=AF_INET, sin_port=htons(4983), sin_addr=inet_addr("127.0.0.1")}, 16) = 0';
  assert.deepEqual(networkEvidence(bind), { launched: false, bound: true, server: [] });
  for (
    const wrong of [
      bind.replace('4983', '4984'),
      bind.replace('127.0.0.1', '0.0.0.0'),
      bind.replace('= 0', '= -1 EADDRINUSE'),
    ]
  ) {
    assert.equal(networkEvidence(wrong).bound, false);
  }
  const call = bind.replace('bind(', 'connect(').replace('4983', '5432');
  const remote = call.replace('127.0.0.1', '192.0.2.1');
  assert.deepEqual(networkEvidence([bind, call, remote].join('\n')), {
    launched: false,
    bound: true,
    server: [
      { call: 'connect', port: 5432, blocked: false },
      { call: 'connect', port: 5432, blocked: true },
    ],
  });
});
Deno.test('Studio pairs split listener calls by thread and keeps outbound evidence', () => {
  const pending =
    '41 bind(3, {sa_family=AF_INET, sin_port=htons(4983), sin_addr=inet_addr("127.0.0.1")}, 16 <unfinished ...>';
  const other = pending.replace('41 bind', '42 bind').replace('4983', '0');
  const ok = '41 <... bind resumed>)             = 0';
  const peer = ok.replace('41 ', '42 ');
  const failed = ok.replace('= 0', '= -1 EADDRINUSE');
  const remote =
    '43 connect(9, {sa_family=AF_INET, sin_port=htons(80), sin_addr=inet_addr("192.0.2.1")}, 16) = -1 ENETUNREACH';
  assert.deepEqual(networkEvidence([other, pending, peer, remote, ok].join('\n')), {
    launched: false,
    bound: true,
    server: [{ call: 'connect', port: 80, blocked: true }],
  });
  for (
    const input of [
      [pending],
      [ok],
      [pending, peer],
      [pending, failed],
      [pending, failed, ok],
      [pending, other, peer, failed],
      [other, peer],
      [pending.replace('127.0.0.1', '0.0.0.0'), ok],
    ]
  ) assert.equal(networkEvidence(input.join('\n')).bound, false);
});
Deno.test('tracer must see the correct executable and listener for each tool', () => {
  const exec = '9 execve("/usr/bin/pgweb", [...], 0x7ffd1200 /* 8 vars */) = 0';
  const bind =
    '9 bind(4, {sa_family=AF_INET, sin_port=htons(8081), sin_addr=inet_addr("127.0.0.1")}, 16) = 0';
  const trace = [exec, bind].join('\n');
  assert.deepEqual(networkEvidence(trace, true), { launched: true, bound: true, server: [] });
  assert.deepEqual(networkEvidence(trace), { launched: false, bound: false, server: [] });
  assert.equal(networkEvidence(exec.replace('pgweb', 'node')).launched, true);
  assert.equal(networkEvidence(exec.replace('= 0', '= -1 ENOENT'), true).launched, false);
  assert.deepEqual(networkEvidence(bind.replace('127.0.0.1', '0.0.0.0'), true).server, [
    { call: 'bind', port: 8081, blocked: true },
  ]);
  const v6 =
    '10 connect(6, {sa_family=AF_INET6, sin6_port=htons(5432), inet_pton(AF_INET6, "::1", &sin6_addr)}, 28) = -1 EINPROGRESS';
  assert.deepEqual(networkEvidence(v6).server, [{ call: 'connect', port: 5432, blocked: false }]);
  assert.throws(() => networkEvidence('10 connect(6, {sa_family=AF_INET, ...'));
});
Deno.test('Studio serves typed browser assets with a binary fallback', () => {
  assert.equal(contentType('/font.woff2'), 'font/woff2');
  assert.equal(contentType('/images/logo.PNG'), 'image/png');
  assert.equal(contentType('/assets/app.mjs'), 'text/javascript');
  assert.equal(contentType('/assets/lib.wasm'), 'application/wasm');
  assert.equal(contentType('/assets/unknown'), 'application/octet-stream');
});
Deno.test('Studio digest covers the complete asset tree and rejects links', () => {
  const root = Deno.makeTempDirSync();
  try {
    Deno.mkdirSync(root + '/assets');
    Deno.writeTextFileSync(root + '/index.html', 'index');
    const path = root + '/assets/ui.js';
    Deno.writeTextFileSync(path, 'one');
    const first = studioAssets(root);
    Deno.writeTextFileSync(path, 'two');
    assert.equal(first.files.get('/assets/ui.js').toString(), 'one');
    const second = studioAssets(root);
    assert.notEqual(first.digest, second.digest);
    Deno.renameSync(path, path + '.old');
    assert.notEqual(second.digest, studioAssets(root).digest);
    Deno.symlinkSync(path + '.old', path);
    assert.throws(() => studioAssets(root));
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});
Deno.test('UI success at the deadline is inclusive and late responses fail', async () => {
  for (const ms of [5000, 5001]) {
    let now = 10;
    const result = await ready(true, () => now, (url: string) => {
      assert.equal(url, ui(true));
      now = ms;
      return 200;
    }, () => false);
    assert.equal(result.readyMs, ms === 5000 ? 5000 : null);
  }
});

Deno.test('Studio accepts split execve only for the intended binary and successful thread', () => {
  const pending = '19 execve("/usr/bin/node", ["node"], 0x7ffd1200 <unfinished ...>';
  const success = '19 <... execve resumed>) = 0';
  const launched = (...lines: string[]) => networkEvidence(lines.join('\n')).launched;
  assert(launched(pending, success));
  assert(!launched('19 write(1, execve("/usr/bin/node", ["node"], 0)) = 0'));
  assert(!launched(pending, '19 write(1, "<... execve resumed>", 21) = 0'));
  assert(!launched(pending, success.replace('19 ', '20 ')));
  assert(!launched(pending, success.replace('= 0', '= -1 ENOENT')));
  assert(
    !launched(
      pending.replace('/usr/bin/node', '/usr/bin/env').replace('["node"]', '["/bin/node", "app"]'),
      success,
    ),
  );
  assert(!launched(pending, success.replace('= 0', '= -1 ENOENT'), success));
});

Deno.test('only an absent UI and the inspected RC distribution allow the diagnostic path', () => {
  const root = Deno.makeTempDirSync();
  const ui = root + '/studio';
  try {
    assert.throws(() => distribution(ui, root));
    Deno.writeTextFileSync(root + '/bin.js', '');
    Deno.writeTextFileSync(root + '/package.json', '{"version":"1.0.0-rc.5"}');
    assert.throws(() => distribution(ui, root));
    Deno.writeTextFileSync(root + '/package.json', '{"version":"1.0.0-rc.6"}');
    assert.deepEqual(distribution(ui, root).kit, { version: '1.0.0-rc.6', html: [] });
    Deno.mkdirSync(root + '/dist');
    Deno.writeTextFileSync(root + '/dist/index.HTML', 'offline');
    assert.throws(() => distribution(ui, root));
    Deno.symlinkSync(root + '/dist', ui);
    assert.throws(() => distribution(ui, root));
    Deno.removeSync(ui);
    Deno.mkdirSync(ui);
    assert.throws(() => distribution(ui, root));
    Deno.writeTextFileSync(ui + '/index.html', 'index');
    assert.equal(distribution(ui, root).assets?.digest, studioAssets(ui).digest);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test('hosted Studio and unsupported SQL Server require exact independent failure evidence', () => {
  const result = simulate('mysql');
  result.disabled = ['mysql', 'mssql', 'sqlite'];
  for (const row of result.rows.slice(0, 4)) {
    const sqlServer = row.engine === 'mssql';
    const diagnostic = sqlServer
      ? refusal(row.engine, unsupported, 1)
      : refusal(row.engine, announcement, null);
    Object.assign(row, {
      assets: null,
      status: 0,
      readyMs: null,
      schema: false,
      observed: null,
      read: false,
      bound: !sqlServer,
      server: [],
      requests: sqlServer
        ? []
        : [{ host: 'local.drizzle.studio', port: 443, blocked: true, ui: true }],
      unavailable: { version: '1.0.0-rc.6', html: [], ...diagnostic },
    });
  }
  studio(JSON.stringify(result));
  for (const exit of [0, null, 2, 124]) assert.throws(() => refusal('mssql', unsupported, exit));
  assert.throws(() => refusal('mssql', announcement, 1));
  assert.throws(() => refusal('mssql', 'other error', 1));
  assert.throws(() => refusal('mysql', unsupported, 1));
  assert.throws(() => refusal('sqlite', announcement, 1));
  assert.throws(() => refusal('postgres', announcement + '.invalid', null));
  for (const [i, row] of result.rows.entries()) {
    const diagnostic = row.unavailable;
    const controls: Record<string, unknown>[] = [
      { exit: 1 },
      { launched: false },
      { bound: !row.bound },
      { requests: i === 2 ? result.rows[0].requests : [] },
      { unavailable: { ...diagnostic, message: 'unknown error' } },
      { unavailable: { ...diagnostic, exit: 137 } },
      { unavailable: { ...diagnostic, html: ['ui/index.html'] } },
      { unavailable: { ...diagnostic, version: '1.0.0' } },
    ];
    if (i < 4) controls.push({ unavailable: undefined }, { status: 200 }, { assets: sha('ui') });
    for (const patch of controls) {
      const changed = structuredClone(result);
      Object.assign(changed.rows[i], patch);
      assert.throws(() => studio(JSON.stringify(changed)), JSON.stringify(patch));
    }
  }
  result.rows.pop();
  assert.throws(() => studio(JSON.stringify(result)));
});
