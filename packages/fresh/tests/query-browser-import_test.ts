import { assertBrowserGraph } from './browser-import-graph.ts';

for (
  const entry of [
    '../src/application/query/mod.ts',
    '../src/application/query-ssr/mod.ts',
    '../../sdk/src/query-client/mod.ts',
    '../../sdk/src/query-client/hydration.ts',
  ]
) {
  Deno.test(`query modules keep server dependencies out of the island graph at ${entry}`, () =>
    assertBrowserGraph(new URL(entry, import.meta.url), { allowRpcPath: true }));
}
