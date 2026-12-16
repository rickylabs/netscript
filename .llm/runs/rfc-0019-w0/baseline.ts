import { strict as assert } from 'node:assert';
import { checked, companion, hashFile, lane, pinnedMain, run, sha } from './evidence.ts';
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
function commandLine(argv: unknown): asserts argv is string[] {
  assert(
    Array.isArray(argv) && argv.length > 1 &&
      argv.every((arg) => typeof arg === 'string' && arg.trim()),
    'missing command or blank argument',
  );
}
function imageSet(...images: unknown[]) {
  for (const image of images) {
    assert(typeof image === 'string' && image.startsWith('sha256:'), 'missing image digest');
    digest(image.slice(7));
  }
  assert(new Set(images).size === images.length, 'image digests must be distinct');
}
// Private content store. Measurements never flow to stdout or public receipts.
export function guarded(store: string, manifestHash: string): void {
  const manifest = JSON.parse(Deno.readTextFileSync(file(store, manifestHash)));
  assert.equal(manifest.baseline, pinnedMain);
  assert(Array.isArray(manifest.runs) && manifest.runs.length === 5);
  const ids = new Set<string>(), outputs = new Set<string>();
  file(store, manifest.workload);
  file(store, manifest.dataset);
  assert.equal(manifest.engine, 'postgres18');
  assert.equal(manifest.postgresMajor, 18);
  assert.equal(manifest.vcpu, 1);
  assert.equal(manifest.mode, 'guarded');
  assert.equal(manifest.window, 'full');
  assert.equal(manifest.steadyRps, 50);
  for (const key of ['clients', 'warmupSeconds', 'warmupWindows', 'durationSeconds']) {
    assert(Number.isSafeInteger(manifest[key]) && manifest[key] > 0, key);
  }
  assert(manifest.warmupWindows >= 2);
  assert(
    Number.isFinite(manifest.maxWarmupDriftPct) &&
      manifest.maxWarmupDriftPct >= 0 && manifest.maxWarmupDriftPct < 100,
  );
  imageSet(manifest.appImage, manifest.pgImage);
  const policy = manifest.policy;
  assert(['cold', 'warm'].includes(policy?.cache));
  assert(
    isDeepStrictEqual(policy, {
      rls: true,
      hooks: true,
      views: true,
      sdkCaching: true,
      otel: 'sanitized',
      cache: policy.cache,
    }),
    'guarded policy mismatch',
  );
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
        'durationSeconds',
        'maxWarmupDriftPct',
        'policy',
        'appImage',
        'pgImage',
      ]
    ) {
      assert(isDeepStrictEqual(r[key], manifest[key]), key);
    }
    assert(
      Number.isFinite(r.warmupDriftPct) && Math.abs(r.warmupDriftPct) <= manifest.maxWarmupDriftPct,
    );
    assert.equal(r.dropped, 0);
    assert.equal(r.errors, 0);
    assert.equal(r.exit, 0);
    assert.equal(r.conformance, true);
    assert(typeof r.id === 'string' && r.id.trim());
    for (const field of ['warmupSeconds', 'ceiling', 'steadyP99Ms', 'peakRssBytes']) {
      assert(Number.isFinite(r[field]) && r[field] > 0, field);
    }
    commandLine(r.argv);
    command ??= r.argv;
    assert(isDeepStrictEqual(r.argv, command), 'command mismatch');
    ids.add(r.id.trim());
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
    commandLine(record.argv);
    imageSet(record.appImage, record.images?.postgres, record.images?.mysql);
    const result = JSON.parse(Deno.readTextFileSync(file(store, record.raw)));
    for (const key of ['argv', 'revision', 'baseline', 'appImage', 'images', 'exit', 'files']) {
      assert(isDeepStrictEqual(result[key], record[key]), key);
    }
    const ancestry = run('git', [
      '--no-replace-objects',
      'merge-base',
      '--is-ancestor',
      companion,
      record.revision,
    ], root);
    assert(ancestry.exit === 0, 'unverified companion ancestry');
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
