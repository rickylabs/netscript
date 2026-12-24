import { receipts as data, RUN_RECEIPTS, sections } from '../content/benchmarks.ts';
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
} from '../content/benchmark-model.ts';
import {
  assert,
  assertEquals,
  assertMatch,
  assertNotMatch,
  assertStringIncludes,
} from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { Benchmark } from '../components/benchmark.tsx';
import { workloadGroups } from '../content/benchmark-workloads.ts';
import { gzipSize } from '../tasks/page-weight.ts';
Deno.test('benchmark ranks use English ordinal suffixes', () => {
  assertEquals(
    [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 111].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '111th'],
  );
});

const render = () => renderToString(<Benchmark baseUrl='https://example.org/a/preview/' />);

Deno.test('the dashboard has every chart, its table and the link to its runs', async () => {
  const bytes = await Deno.readFile(new URL('../content/benchmark-data.json', import.meta.url));
  assert(await gzipSize(bytes) <= 20 * 1024);
  assertEquals(JSON.parse(new TextDecoder().decode(bytes)), data);
  const html = render();
  assertStringIncludes(html, RUN_RECEIPTS);
  assertEquals(html.match(/data-status="ready"/g)?.length, 14);
  assertEquals(html.match(/<summary aria-label="Table for/g)?.length, 21);
  for (const { id } of sections) assertStringIncludes(html, `id="${id}"`);
  assert(!html.includes('id="server-side-rendering"'));
  // The landing page reads the same file and finds NetScript by this name.
  for (const cells of Object.values(data.cells)) assert(next in cells);
  assertEquals(data.labels[next], 'NetScript');
  const { rps, p, idle, peak } = data.cells['batteries.2'][next];
  assertEquals([rps, p[3], idle, peak], [4616, 36.4, 26, 91]);
});

Deno.test('the page names one NetScript and no version of it', () => {
  const text = render().replace(/<style>.*?<\/style>|<[^>]+>/gs, ' ');
  for (
    const source of [text, JSON.stringify(Object.values(data.labels)), JSON.stringify(edition1)]
  ) {
    assertNotMatch(source, /NetScript-(next|stable)|\bns-(next|stable)|prototype|JSR|\b0\.0\.\d/i);
  }
  assertEquals(Object.keys(data.cells['raw.1']).filter((id) => id.startsWith('netscript')), [next]);
  assertEquals(Object.keys(data.cold), [`${next}.raw`, `${next}.batteries`]);
});
Deno.test('every shareable comparison uses one workload, budget and eligible rival', () => {
  assertEquals(groups[family('phoenix')], 'PHP, Python, Ruby, Elixir');
  for (const cpu of cpus) {
    for (const mode of ['batteries', 'raw']) {
      for (const group of groups.keys()) {
        const state = { cpu, group, mode, vs: 'unknown' };
        const m = comparison(data, state);
        assert(m.rivals.includes(m.vs));
        assert(m.ids.includes(next));
        assertEquals(m.picks, [next, m.vs]);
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

const WORKLOADS = {
  F1: 'web-ssr-f1',
  F2: 'streaming-ssr-f2',
  desktopLinux: 'desktop-linux',
  C1: 'cache-singleflight',
  P9: 'durable-recovery',
  S2: 'service-extraction',
  D5: 'rls-isolation',
  D4: 'cache-invalidation',
  D2: 'pg18-redis',
  S5: 'mcp-surface',
  F6: 'interactive-ssr',
  P3: 'webhook-burst',
  E4: 'refactor-safety',
} as const;

Deno.test('each confirmed workload has a section that both of its links find', () => {
  const html = render();
  assertEquals(edition1.evidence, 'confirmed');
  assertEquals(Object.keys(edition1.tracks).sort(), Object.keys(WORKLOADS).sort());
  assertEquals(
    workloadGroups.flatMap(({ workloads }) => workloads).map(({ id }) => id).sort(),
    Object.values(WORKLOADS).sort(),
  );
  for (const [track, id] of Object.entries(WORKLOADS)) {
    const { anchor } = edition1.tracks[track as keyof typeof WORKLOADS];
    assertMatch(html, new RegExp(`<section[^>]* id="${id}"`));
    assertStringIncludes(html, `href="#${id}"`);
    assertEquals(html.split(`id="${anchor.split('#')[1]}"`).length, 2, anchor);
  }
  assertStringIncludes(html, '/a/preview/benchmarks/edition-1.json');
  assertStringIncludes(html, 'id="edition-1-method"');
});

Deno.test('the workload tables show every stack with the median and the range of its runs', () => {
  const { E4, desktopLinux, ...tracks } = edition1.tracks;
  const find = (track: keyof typeof WORKLOADS) =>
    workloadGroups.flatMap(({ workloads }) => workloads).find(({ id }) => id === WORKLOADS[track])!;
  const rowsOf = (track: keyof typeof WORKLOADS) =>
    find(track).results!.groups.flatMap(({ rows }) => rows);
  for (const [track, { rows }] of Object.entries(tracks)) {
    const shown = rowsOf(track as keyof typeof tracks);
    assertEquals(shown.length, rows.length, track);
    assertEquals(
      shown.filter(({ ours }) => ours).length,
      rows.filter(({ stack }) => stack === 'netscript').length,
      track,
    );
    for (const { name, ours } of shown) assertEquals(name === 'NetScript', ours, track);
    for (const { metrics } of rows) {
      for (const { trials } of Object.values(metrics)) assertEquals(trials, 8);
    }
  }
  assertEquals(rowsOf('desktopLinux').length, desktopLinux.rows.length);
  assertEquals(rowsOf('C1').length, 18);
  assertEquals(find('E4').changes?.length, E4.total);
  const valuesOf = (track: keyof typeof WORKLOADS, row: number) =>
    rowsOf(track)[row].values.map(({ text, range }) => range ? `${text} (${range})` : text)
      .map((text) => text.replaceAll('\u00a0', ' '));
  // One row of each kind against the file of the run.
  assertEquals(valuesOf('F1', 1), [
    '3,511.4 (3,278.7 to 3,857.4)',
    '15.55 (12.85 to 18.48)',
    '0',
  ]);
  assertEquals(valuesOf('F1', 2)[0], '3,044.7 (2,494.7 to 3,148.1)');
  assertEquals(valuesOf('P9', 0).slice(0, 3), ['1,040 of 1,040', '0', '100%']);
  assertEquals(valuesOf('F6', 0).slice(2), ['0.245', '56.61']);
  assertEquals(valuesOf('C1', 0)[0], '1');
  assertEquals(valuesOf('P3', 0)[0], '5,482.4 (2,404.8 to 8,601.8)');
  assertEquals(valuesOf('D5', 1)[0], '8 of 8');
  assertEquals(find('E4').figure, '12 of 12');
});

Deno.test('every region of the page has a name of its own', () => {
  const html = render();
  const visibleHtml = html.replace(/<details\b[^>]*>[\s\S]*?<\/details>/g, '');
  const regionLabels: string[] = [];
  for (const match of visibleHtml.matchAll(/<(section|[a-z0-9-]+)([^>]*)>/gi)) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];
    const isRegion = (tag === 'section' && /\baria-label(?:ledby)?=/.test(attrs)) ||
      /\brole="region"/.test(attrs);
    if (!isRegion) continue;
    const direct = attrs.match(/\baria-label="([^"]+)"/)?.[1];
    const ref = attrs.match(/\baria-labelledby="([^"]+)"/)?.[1];
    const resolved = direct ??
      (ref ? visibleHtml.match(new RegExp(`id="${ref}"[^>]*>([^<]+)<`))?.[1] : undefined);
    assert(resolved, `Unnamed region landmark on <${tag}${attrs}>`);
    regionLabels.push(resolved);
  }
  assert(regionLabels.length >= 45, `${regionLabels.length} regions`);
  assertEquals(new Set(regionLabels).size, regionLabels.length);
});
