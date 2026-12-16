import { strict as assert } from 'node:assert';
import { matrix } from './verify-studio-offline.ts';
import { contentType, studioAssets } from './fixtures/studio/assets.mjs';
import { networkEvidence, offline, ready, ui } from './fixtures/studio/policy.mjs';
import { studio } from './thresholds.ts';
import { dir, hashFile } from './evidence.ts';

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
Deno.test('Studio crashes select an independent PgWeb read without Studio assets, with no Docker', () => {
  const runner = 'linux@sha256:' + 'ab'.repeat(32);
  const image = 'sha256:' + 'cd'.repeat(32);
  for (const pgExit of [0, 1]) {
    const calls: string[] = [];
    const result = matrix(Array(4).fill(runner), (args) => {
      const pgweb = args.at(-1) === 'pgweb';
      const data = {
        engine: 'postgres',
        tool: pgweb ? 'pgweb' : 'studio',
        status: 200,
        schema: true,
        read: true,
        readyMs: 400,
        requests: [{ host: '127.0.0.1', blocked: false, ui: true }],
        server: [{ blocked: false }],
        lock: hashFile(dir + '/fixtures/studio/package-lock.json'),
        assets: pgweb ? null : 'ab'.repeat(32),
      };
      if (args[0] !== 'run') return { exit: 0, stdout: image, stderr: '' };
      calls.push(data.tool);
      if (!pgweb) return { exit: 1, stdout: '', stderr: 'crash' };
      return { exit: pgExit, stdout: JSON.stringify(data), stderr: '' };
    });
    assert.deepEqual(calls, ['studio', 'studio', 'studio', 'studio', 'pgweb']);
    assert.equal(result.postgres, 'pgweb');
    assert.deepEqual(result.disabled, ['mysql', 'mssql', 'sqlite']);
    if (pgExit) assert.throws(() => studio(JSON.stringify(result)));
    else studio(JSON.stringify(result));
  }
});
Deno.test('SQLite listener evidence distinguishes a bind from an outbound call', () => {
  const bind =
    '41 bind(8, {sa_family=AF_INET, sin_port=htons(4983), sin_addr=inet_addr("127.0.0.1")}, 16) = 0';
  assert.deepEqual(networkEvidence(bind), { bound: true, server: [] });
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
    bound: true,
    server: [
      { call: 'connect', blocked: false },
      { call: 'connect', blocked: true },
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
    bound: true,
    server: [{ call: 'connect', blocked: true }],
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
