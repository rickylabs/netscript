import { strict as assert } from 'node:assert';
import { hashFile, lane, pinnedMain } from './evidence.ts';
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
  assert(Deno.lstatSync(path).isFile());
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
  for (const hash of manifest.runs) {
    const r = JSON.parse(Deno.readTextFileSync(file(store, hash)));
    assert.equal(r.revision, pinnedMain);
    assert.equal(r.workload, manifest.workload);
    assert.equal(r.dataset, manifest.dataset);
    assert.equal(r.clients, manifest.clients);
    assert(Number.isSafeInteger(r.clients) && r.clients > 0);
    assert.equal(r.engine, 'postgres18');
    assert.equal(r.vcpu, 1);
    assert.equal(r.mode, 'guarded');
    assert.equal(r.steadyRps, 50);
    assert.equal(r.dropped, 0);
    assert.equal(r.errors, 0);
    assert.equal(r.exit, 0);
    assert.equal(r.conformance, true);
    assert(typeof r.id === 'string' && r.id.trim() && Array.isArray(r.argv) && r.argv.length > 1);
    for (const field of ['warmupSeconds', 'ceiling', 'steadyP99Ms', 'peakRssBytes']) {
      assert(Number.isFinite(r[field]) && r[field] > 0, field);
    }
    assert(/^sha256:[0-9a-f]{64}$/.test(r.image));
    digest(r.image.slice(7));
    file(store, r.raw);
    ids.add(r.id);
    outputs.add(r.raw);
  }
  assert.equal(ids.size, 5);
  assert.equal(outputs.size, 5);
}
export function recovery(store: string, manifestHash: string): Record<string, string> {
  const record = JSON.parse(Deno.readTextFileSync(file(store, manifestHash)));
  revision(record.revision);
  assert(['original', 'rerun'].includes(record.kind));
  if (record.kind === 'rerun') {
    assert.equal(record.baseline, pinnedMain);
    assert.equal(record.exit, 0);
    assert(Array.isArray(record.argv) && record.argv.length > 1);
    file(store, record.raw);
    for (const name of ['postgres', 'mysql']) digest(record.images[name]);
  }
  const hashes: Record<string, string> = {};
  for (const path of lane) {
    const hash = record.files[path];
    const text = Deno.readTextFileSync(file(store, hash));
    assert(text.trim().length > 0);
    if (path.endsWith('.json')) assert(Object.keys(JSON.parse(text)).length);
    hashes[path] = hash;
  }
  assert.equal(new Set(Object.values(hashes)).size, 4);
  return hashes;
}
