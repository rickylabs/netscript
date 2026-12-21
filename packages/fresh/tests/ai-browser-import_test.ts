import { assertBrowserGraph } from './browser-import-graph.ts';

for (const subpath of ['ai', 'streams']) {
  Deno.test(
    `@netscript/fresh/${subpath} remains browser-safe without node: or logger/kv/service runtime edges`,
    () => assertBrowserGraph(new URL(`../src/runtime/${subpath}/mod.ts`, import.meta.url)),
  );
}
