import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderToString } from 'preact-render-to-string';
import { match } from '../components/explorer-guidance.tsx';
import { type Corpus, type Explorer, type Module, queries } from '../content/explorer-model.ts';
import { paths } from '../content/explorer-paths.ts';
import SystemExplorer from '../islands/SystemExplorer.tsx';

Deno.test('each boundary names two steps and describes placement, configuration and failure', () => {
  assertEquals(paths.length, 5);
  for (const path of paths) {
    const ids = new Set(path.nodes.map((n) => n.id));
    assertEquals(ids.size, path.nodes.length);
    assert(path.route.includes(path.primary));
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
