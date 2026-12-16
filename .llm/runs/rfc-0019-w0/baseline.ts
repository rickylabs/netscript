import { strict as assert } from 'node:assert';
import { checked, hashFile, lane, pinnedMain, sha } from './evidence.ts';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';

export function digest(value: unknown): asserts value is string {
  assert(
    typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && new Set(value).size > 1,
    'invalid SHA-256',
  );
}
export function revision(value: unknown): asserts value is string {
  assert(
    typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && new Set(value).size > 1,
    'invalid Git revision',
  );
}
function file(store: string, hash: unknown) {
  digest(hash);
  const path = join(store, hash);
  assert(Deno.lstatSync(path).isFile);
  assert.equal(hashFile(path), hash);
  return path;
}
// Private content store. Measurements never flow to stdout or public receipts.
export function guarded(store: string, manifestHash: string): void {
  const manifest = JSON.parse(Deno.readTextFileSync(file(store, manifestHash)));
  assert.equal(manifest.baseline, pinnedMain);
  assert.equal(manifest.runs.length, 5);
  const ids = new Set<string>(), outputs = new Set<string>();
  file(store, manifest.workload);
  file(store, manifest.dataset);
  assert.equal(manifest.engine, 'postgres18');
  assert.equal(manifest.postgresMajor, 18);
  assert.equal(manifest.vcpu, 1);
  assert.equal(manifest.mode, 'guarded');
  assert.equal(manifest.window, 'full');
  assert.equal(manifest.steadyRps, 50);
  for (const key of ['clients', 'warmupSeconds', 'warmupWindows']) {
    assert(Number.isSafeInteger(manifest[key]) && manifest[key] > 0, key);
  }
  assert(manifest.warmupWindows >= 2);
  for (const key of ['appImage', 'pgImage']) {
    assert.match(manifest[key], /^sha256:[0-9a-f]{64}$/);
    digest(manifest[key].slice(7));
  }
  assert.notEqual(manifest.appImage, manifest.pgImage);
  const policy = manifest.policy;
  for (const key of ['rls', 'hooks', 'views']) assert.equal(policy[key], true, key);
  assert.equal(policy.otel, 'sanitized');
  assert(['cold', 'warm'].includes(policy.cache));
  let command: string[] | undefined;
  for (const hash of manifest.runs) {
    const { raw, ...r } = JSON.parse(Deno.readTextFileSync(file(store, hash)));
    const result = JSON.parse(Deno.readTextFileSync(file(store, raw)));
    // Raw full-window output is private. Do not print field values in assertion diagnostics.
    assert(isDeepStrictEqual(result, r), 'private raw run disagrees with summary');
    assert.equal(r.revision, pinnedMain);
    for (
      const key of [
        'workload',
        'dataset',
        'clients',
        'engine',
        'postgresMajor',
        'vcpu',
        'mode',
        'window',
        'steadyRps',
        'warmupSeconds',
        'warmupWindows',
        'policy',
        'appImage',
        'pgImage',
      ]
    ) {
      assert.deepEqual(r[key], manifest[key], key);
    }
    assert(Number.isFinite(r.warmupDriftPct));
    assert.equal(r.dropped, 0);
    assert.equal(r.errors, 0);
    assert.equal(r.exit, 0);
    assert.equal(r.conformance, true);
    assert(typeof r.id === 'string' && r.id.trim() && Array.isArray(r.argv) && r.argv.length > 1);
    for (const field of ['warmupSeconds', 'ceiling', 'steadyP99Ms', 'peakRssBytes']) {
      assert(Number.isFinite(r[field]) && r[field] > 0, field);
    }
    assert(r.argv.every((arg: unknown) => typeof arg === 'string' && arg.trim()));
    command ??= r.argv;
    assert.deepEqual(r.argv, command);
    ids.add(r.id);
    outputs.add(raw);
  }
  assert.equal(ids.size, 5);
  assert.equal(outputs.size, 5);
}
export function recovery(
  store: string,
  manifestHash: string,
  root: string,
): { kind: string; revision: string; hashes: Record<string, string>; digest: string } {
  const record = JSON.parse(Deno.readTextFileSync(file(store, manifestHash)));
  revision(record.revision);
  assert(['original', 'rerun'].includes(record.kind));
  assert.equal(
    checked('git', ['--no-replace-objects', 'rev-parse', record.revision + '^{commit}'], root),
    record.revision,
  );
  if (record.kind === 'rerun') {
    assert.equal(record.baseline, pinnedMain);
    assert.equal(record.exit, 0);
    assert(Array.isArray(record.argv) && record.argv.length > 1);
    const result = JSON.parse(Deno.readTextFileSync(file(store, record.raw)));
    for (const key of ['argv', 'revision', 'baseline', 'images', 'exit', 'files']) {
      assert.deepEqual(result[key], record[key], key);
    }
    for (const name of ['postgres', 'mysql']) digest(record.images[name]);
  }
  const hashes: Record<string, string> = {};
  for (const path of lane) {
    const hash = record.files[path];
    const text = Deno.readTextFileSync(file(store, hash));
    assert(text.trim().length > 0);
    if (path.endsWith('.json')) assert(Object.keys(JSON.parse(text)).length);
    if (record.kind === 'original') {
      const git = new Deno.Command('git', {
        args: ['--no-replace-objects', 'cat-file', 'blob', record.revision + ':' + path],
        cwd: root,
      }).outputSync();
      assert(git.success);
      assert.equal(sha(git.stdout), hash);
    }
    hashes[path] = hash;
  }
  assert.equal(new Set(Object.values(hashes)).size, 4);
  const read = (path: string) => JSON.parse(Deno.readTextFileSync(file(store, hashes[path])));
  const summary = read(lane[1]);
  assert.deepEqual(summary.features, read(lane[2]));
  assert.deepEqual(summary.dx, read(lane[3]));
  return { kind: record.kind, revision: record.revision, hashes, digest: manifestHash };
}
