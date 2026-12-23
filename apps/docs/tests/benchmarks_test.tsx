import { receipts as data } from '../content/benchmarks.ts';
import edition1 from '../content/benchmark-edition1.json' with { type: 'json' };
import {
  cacheLinks,
  comparison,
  cpus,
  defaults,
  family,
  fromUrl,
  groups,
  next,
  ordinal,
  query,
  stable,
} from '../content/benchmark-model.ts';
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { Benchmark } from '../components/benchmark.tsx';
import {
  BENCHMARK_PROVENANCE,
  PG18_RANKINGS,
} from '../../../docs/site/comparisons/_two-series-data.ts';
import { gzipSize } from '../tasks/page-weight.ts';
Deno.test('benchmark ranks use English ordinal suffixes', () => {
  assertEquals(
    [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 111].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '111th'],
  );
});

Deno.test('dashboard measurements match the published workloads and units', async () => {
  const bytes = await Deno.readFile(new URL('../content/benchmark-data.json', import.meta.url));
  assert(await gzipSize(bytes) <= 20 * 1024);
  assertEquals(JSON.parse(new TextDecoder().decode(bytes)), data);
  const html = renderToString(<Benchmark baseUrl='https://example.org/a/preview/' />);
  assertStringIncludes(html, '/a/preview/comparisons/benchmarks/#method');
  assertStringIncludes(html, BENCHMARK_PROVENANCE.repoUrl);
  assertEquals(html.match(/data-status="ready"/g)?.length, 15);
  assertEquals(html.match(/<summary aria-label="Table for/g)?.length, 24);
  for (const workload of ['batteries', 'raw'] as const) {
    for (const cpu of [1, 2, 4] as const) {
      for (const row of PG18_RANKINGS[workload][cpu]) {
        const cell = data.cells[(workload + '.' + cpu) as keyof typeof data.cells] as Record<
          string,
          { rps: number; p: number[]; peak: number }
        >;
        const value = cell[row.id];
        if (!value) {
          assertEquals([cpu, row.id], [1, 'encore-prisma']);
          continue;
        }
        assertEquals(
          [value.rps, value.p[3], value.peak],
          [row.rps, row.p99Ms, row.peakMiB],
          workload + cpu + row.id,
        );
      }
    }
  }
});
Deno.test('every shareable comparison uses one workload, budget and eligible rival', () => {
  assertEquals(groups[family('phoenix')], 'PHP, Python, Ruby, Elixir');
  for (const cpu of cpus) {
    for (const mode of ['batteries', 'raw']) {
      for (const group of groups.keys()) {
        const state = { cpu, group, mode, vs: 'unknown' };
        const m = comparison(data, state);
        assert(m.rivals.includes(m.vs));
        assert(m.ids.includes(next) && m.ids.includes(stable));
        assertEquals(m.metrics.length, mode === 'raw' ? 5 : 8);
        for (const vs of m.rivals) {
          assert(!group || family(vs) === group);
          const chosen = { ...state, vs };
          assertEquals(fromUrl(new URLSearchParams(query(chosen))), chosen);
          assertEquals(comparison(data, chosen).vs, vs);
          assertEquals(cacheLinks(m.cells[vs]), []);
        }
        for (const stack of m.scaled) {
          assertEquals(stack.history[cpus.indexOf(cpu)], stack.rps);
        }
      }
    }
  }
  assertEquals(fromUrl(new URLSearchParams('cpu=8&mode=invalid&group=other')), defaults);
  const m = comparison(data, defaults);
  const links = cacheLinks(m.cells[next]);
  assertEquals(links[0].value + links[1].value, 92387);
  assertEquals(links[2].value, 63087);
  assertEquals(m.rank(next, 0), 3);
});

Deno.test('edition 1 web and desktop tables render confirmed anchors and raw json link', () => {
  const html = renderToString(<Benchmark baseUrl='https://example.org/a/preview/' />);
  for (
    const anchor of [
      'id="web-ssr-f1"',
      'id="streaming-ssr-f2"',
      'id="desktop-linux"',
      'id="edition-1-method"',
      '/a/preview/benchmarks/edition-1.json',
    ]
  ) {
    assertStringIncludes(html, anchor);
  }
  assertEquals(edition1.evidence, 'confirmed');
  assertEquals(edition1.tracks.F1.rows.length, 6);
  assertEquals(edition1.tracks.F2.rows.length, 4);
  assertEquals(edition1.tracks.desktopLinux.rows.length, 6);
  for (const row of edition1.tracks.F1.rows) {
    assertEquals(row.metrics['f.page_rps'].trials, 8);
  }
  for (const row of edition1.tracks.F2.rows) {
    assertEquals(row.metrics['f.shell_ms'].trials, 8);
  }
  for (const row of edition1.tracks.desktopLinux.rows) {
    assertEquals(row.memoryPssMb.trials, 8);
    assertEquals(row.activeCpuPct.trials, 5);
  }
  const editionSlice = html.slice(html.indexOf('<div class="edition1">'));
  const regionLabels = [
    ...[...editionSlice.matchAll(/<(?:section|div)[^>]*\baria-label="([^"]+)"/g)].map((m) => m[1]),
    ...[...editionSlice.matchAll(/<h2 id="([^"]+)">([^<]+)<\/h2>/g)].map((m) => m[2]),
  ];
  assertEquals(regionLabels.length, 7);
  assertEquals(new Set(regionLabels).size, regionLabels.length);
});
