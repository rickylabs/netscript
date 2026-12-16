import { strict as assert } from 'node:assert';
import { matrix } from './verify-studio-offline.ts';
import { offline, ready, ui } from './fixtures/studio/policy.mjs';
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
