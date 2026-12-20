import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { clean, match } from '../components/explorer-guidance.tsx';
import { type Corpus, type Explorer, type Module, queries } from '../content/explorer-model.ts';
import { paths } from '../content/explorer-paths.ts';
import SystemExplorer from '../islands/SystemExplorer.tsx';

Deno.test('each boundary names two steps and describes placement, configuration and failure', () => {
  assertEquals(paths.length, 5);
  for (const path of paths) {
    const ids = new Set(path.nodes.map((n) => n.id));
    assertEquals(ids.size, path.nodes.length);
    assert(path.route.includes(path.primary));
    assertEquals(new Set(path.edges.map((e) => e.change)).size, path.edges.length);
    for (const edge of path.edges) {
      assert(ids.has(edge.from) && ids.has(edge.to));
      for (const value of [edge.payload, edge.config, edge.change, edge.failure, edge.verb]) {
        assert(value.length);
      }
    }
  }
});

Deno.test('static HTML includes the selected call, phone rail and API links', () => {
  const modules = paths[0].nodes.map(({ owner }, i): Module => ({
    name: '@netscript/' + owner,
    id: owner,
    band: i,
    plugin: false,
    href: '/reference/' + owner + '/',
    imports: [],
    highlights: [],
    map: [0, 0],
    width: 100,
    orbit: [0, 0],
  }));
  const graph: Explorer = {
    modules,
    paths,
    total: modules.length,
    base: '/',
    legacy: 'https://example.com/',
    channel: 'next',
    arcs: [],
  };
  const html = renderToString(<SystemExplorer graph={graph} />);
  for (
    const phrase of [
      'data-status="ready"',
      'Immediate connections',
      'members.invite',
      'SDK client → Members service',
      'What can fail',
      '/reference/sdk/',
      '<noscript>',
    ]
  ) assertStringIncludes(html, phrase);
  assert(!html.includes('graph-index.json'));
});

Deno.test('free text matches sections with resolved neighbors and keeps weak matches distinct from recordings', () => {
  const corpus: Corpus = {
    revision: 'test',
    examples: [],
    sections: ['Task queue', 'Worker process'].map((heading) => ({
      heading,
      section: heading,
      slug: 'workers',
      excerpt: 'Runs a job.',
    })),
    links: [[1], []],
    sizes: {},
    reading: [],
  };
  assertEquals(match(corpus, 'task queue').related, [1]);
  assert(match(corpus, 'unknown request').weak);
  assertEquals(match(corpus, 'unknown request').ids, []);
  assertEquals(match(corpus, queries[0]).example, 0);
});

Deno.test('guidance preserves technical versions and normalizes separators', () => {
  assertEquals(
    clean('`v1.0`  \u2014 OAuth 2.0 \u00b7 HTTP/1.1 \u2022 **A2UI v1.0**'),
    'v1.0, OAuth 2.0, HTTP/1.1, A2UI v1.0',
  );
});
