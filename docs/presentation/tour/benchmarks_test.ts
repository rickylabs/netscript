import { assert, assertEquals } from '@std/assert';
import {
  CORE_MYSQL_AND_PG_FRAMEWORKS,
  ENTERPRISE_SLO_SERIES,
  SUBSYSTEM_PANELS,
} from '../../site/comparisons/_benchmarks-data.ts';

const html = await Deno.readTextFile(new URL('./benchmarks.html', import.meta.url));
const json = html.match(/<script id="report" type="application\/json">([\s\S]*?)<\/script>/);
assert(json);
const report = JSON.parse(json[1]);

Deno.test('The tour payload omits memory measurements and private trial identifiers', () => {
  assert(!/ramMiB|memoryBytes|\bMiB\b|"receipts?"|sha256|\/home\//i.test(json[1]));
});

Deno.test('Capacity uses both NetScript configurations, including the one-CPU regression', () => {
  const expected = ENTERPRISE_SLO_SERIES.filter((row) =>
    row.variant === 'default' || row.variant === 'optin'
  ).map(({ variant, coreSlos }) => ({
    variant,
    rows: coreSlos.map(({ vcpu, sloRps, nextFailRps, nextFailP99Ms, winP50Ms, winP99Ms }) => ({
      vcpu,
      sloRps,
      nextFailRps,
      nextFailP99Ms,
      winP50Ms,
      winP99Ms,
    })),
  }));
  assertEquals(report.scale, expected);
  assert(report.scale[1].rows[0].sloRps < report.scale[0].rows[0].sloRps);
  assertEquals(report.scale[1].rows[2].sloRps, 750);
});

Deno.test('The isolated database chart keeps all five TypeScript paths', () => {
  const expected = SUBSYSTEM_PANELS.find((s) => s.id === 's9')!.peers.filter((p) =>
    /^(netscript|nestjs|encore)-s9 /.test(p.stack)
  ).map(({ stack, primaryValue, imageMB }) => ({ stack, primaryValue, imageMB }));
  assertEquals(expected.length, 5);
  assertEquals(report.join, expected);
});

Deno.test('Deployment measurements come from the read-only PostgreSQL builds', () => {
  const expected = CORE_MYSQL_AND_PG_FRAMEWORKS.filter((r) => r.db === 'postgres' && r.isNetScript)
    .map(({ id, coldStartP50Ms, coldStartP95Ms, imageMB }) => ({
      id,
      coldStartP50Ms,
      coldStartP95Ms,
      imageMB,
    }));
  assertEquals(report.deployment, expected);
});

Deno.test('Comparison uses actual test implementations with six named providers', () => {
  const profiles = new Set<string>();
  for (const app of report.apps) {
    assert(!profiles.has(app.id));
    profiles.add(app.id);
    assert(['default', 'tuned'].includes(app.variant));
    assertEquals(app.features.length, 6);
    for (const [kind, description] of app.features) {
      assert(['first-party', 'third-party', 'custom', 'mixed'].includes(kind));
      assert(description.trim().length > 0);
    }
  }
  for (
    const id of [
      'netscript',
      'netscript-tuned',
      'laravel-fpm',
      'laravel-octane',
      'nextjs',
      'dotnet-minimal',
      'spring',
      'rails',
      'fastapi',
      'go-gin',
      'express-prisma',
      'go-gin-gorm',
    ]
  ) assert(profiles.has(id), id);
  for (const id of ['encore', 'rust-axum', 'phoenix', 'quarkus', 'netscript-preview']) {
    assert(!profiles.has(id));
  }
  assert(!/screen-priority-1|11-feature|Raw CRUD|\/home\/agent/.test(html));
});

Deno.test('The manual and both tour entry points share the same measured cells', async () => {
  const file = (s: string) => Deno.readTextFile(new URL(s, import.meta.url));
  const manual = JSON.parse(await file('../../site/comparisons/_pg18.json'));
  const brand = JSON.parse(
    (await file('../brand/results.js')).split('presentationReport=')[1].trim().slice(0, -1),
  );
  for (const data of [brand, report]) {
    for (const key of ['generatedAt', 'protocol', 'cells', 'preview', 'pending', 'source']) {
      assertEquals(data[key], manual[key]);
    }
  }
  assert(manual.cells.every((c: { variant: string }) => c.variant !== 'preview'));
  assert(manual.preview.every((c: { id: string }) => c.id === 'netscript-preview'));
  assertEquals(report.study, brand.study);
  assert(!('study' in manual));
});

Deno.test('The dated recovery study keeps its own versions, scope and probe limits', () => {
  const { content } = report.study;
  for (
    const phrase of [
      '2026-12-02',
      'one 60-second probe per rate',
      'NetScript 0.0.10',
      'Encore.ts 1.58.10',
      'Laravel for Rust 0.1.4',
      'Deployment footprint including sidecars',
      'dead-letter queue',
      'replay missed events',
      'Saga compensation',
    ]
  ) assert(content.includes(phrase), phrase);
  assert(!/0\.0\.11|NetScript Next|\/home\//.test(content));
});
