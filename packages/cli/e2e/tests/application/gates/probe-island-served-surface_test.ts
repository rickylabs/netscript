import { assertEquals, assertFalse, assertRejects } from '@std/assert';

import {
  collectIslandServedSurface,
  probeIslandServedSurface,
} from '../../../src/application/gates/scaffold/runtime/probe-island-served-surface.ts';

const PAGE = `<!doctype html>
<html><head>
  <link rel="modulepreload" href="/@id/fresh:client-entry">
</head><body>
  <!--frsh:island:PeopleIsland:1:--><div>People</div><!--/frsh:island-->
  <script type="module">
    import { boot } from "/@id/fresh:client-entry";
    import PeopleIsland from "/@id/fresh-island::PeopleIsland";
    boot({ PeopleIsland });
  </script>
</body></html>`;

Deno.test('served-surface receipt proves marker and every referenced Fresh module', async () => {
  const requested: string[] = [];
  const receipt = await collectIslandServedSurface('http://localhost:41234/people', {
    fetch: (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith('/people')) {
        return Promise.resolve(
          new Response(PAGE, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
        );
      }
      const body = url.includes('PeopleIsland')
        ? 'export default function PeopleIsland() {}'
        : 'export function boot() {}';
      return Promise.resolve(
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8' },
        }),
      );
    },
  });

  assertEquals(receipt.markers, ['frsh:island:PeopleIsland:1:']);
  assertEquals(receipt.scripts.length, 2);
  assertEquals(receipt.scripts.every((script) => script.status === 200), true);
  assertEquals(receipt.scripts.every((script) => script.contentType?.includes('javascript')), true);
  assertEquals(receipt.bundleHit, true);
  assertEquals(requested, [
    'http://localhost:41234/people',
    'http://localhost:41234/@id/fresh:client-entry',
    'http://localhost:41234/@id/fresh-island::PeopleIsland',
  ]);
  assertFalse(requested.some((url) => url.includes('ServiceShowcaseLab')));
});

Deno.test('served-surface probe persists its receipt before rejecting a missing island export', async () => {
  const persisted: unknown[] = [];
  await assertRejects(
    () =>
      probeIslandServedSurface('/workspace/project', 'inventory-web', '/workspace/apphost.mts', {
        resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
        fetch: (input) => {
          const url = String(input);
          return Promise.resolve(
            url.endsWith('/people')
              ? new Response(PAGE, { status: 200, headers: { 'content-type': 'text/html' } })
              : new Response('export const unrelated = true;', {
                status: 200,
                headers: { 'content-type': 'text/javascript' },
              }),
          );
        },
        persist: (receipt) => {
          persisted.push(receipt);
          return Promise.resolve();
        },
      }),
    Error,
    'did not contain PeopleIsland',
  );
  assertEquals(persisted.length, 1);
});

const ROUTE_MODULE = '/routes/people/(_islands)/PeopleIsland.tsx';
const INDEXED_PAGE = `<!--fresh-island:0-->Menu<!--/fresh-island-->
<!--fresh-island:1:key--><div data-query-result>People</div><!--/fresh-island-->
<script type="module">import {default as _2} from "${ROUTE_MODULE}";
import {default as _0} from "/menu.tsx";import {boot as _3} from "/boot.js";
const data=(function(a){return {islands:[{Component:_0,props:{label:"{Component:_2,props:"}},{Component:_2,props:a}],events:[],signals:[]}}({}));_3(data);</script>`;

function checkIndexedPage(html: string, body = 'export default function PeopleIsland() {}') {
  return probeIslandServedSurface('/project', 'web', 'apphost.mts', {
    resolveLiveUrls: () => Promise.resolve(['http://localhost/']),
    fetch: (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/people') return Promise.resolve(new Response(html));
      // A mention of the island in another module must never satisfy the bundle check.
      return Promise.resolve(
        new Response(path === ROUTE_MODULE ? body : '// PeopleIsland', {
          headers: { 'content-type': 'text/javascript' },
        }),
      );
    },
  });
}

Deno.test('Fresh 3 uses the boot array index, independent of the module alias number', async () => {
  const receipt = await checkIndexedPage(INDEXED_PAGE);
  assertEquals(receipt.markers, ['fresh-island:0', 'fresh-island:1:key']);
  assertEquals(receipt.binding, {
    marker: 'fresh-island:1:key',
    moduleUrl: 'http://localhost' + ROUTE_MODULE,
  });
  assertEquals(receipt.scripts.length, 3);
});

Deno.test('Fresh 3 counts repeated components serialized through a shared alias', async () => {
  const repeated = INDEXED_PAGE
    .replace(
      '<!--fresh-island:1:key-->',
      '<!--fresh-island:1-->Menu<!--/fresh-island--><!--fresh-island:2:key-->',
    )
    .replace('(function(a)', '(function(a,b)')
    .replace('{Component:_0,props:', '{Component:b,props:{}},{Component:b,props:')
    .replace('}}({}));', '}}({},_0));');
  const receipt = await checkIndexedPage(repeated);
  assertEquals(receipt.binding?.marker, 'fresh-island:2:key');
  await assertRejects(() => checkIndexedPage(repeated.replace('island:2:key', 'island:3:key')));
});

Deno.test('Fresh 3 rejects unmatched markers, boot bindings, route modules and missing exports', async () => {
  for (
    const html of [
      INDEXED_PAGE.replace('island:1:key', 'island:2'),
      INDEXED_PAGE.replace('island:0', 'island:1'),
      INDEXED_PAGE.replace('data-query-result', 'data-unrelated'),
      INDEXED_PAGE.replace('Component:_2,props:a', 'Component:_0,props:a'),
      INDEXED_PAGE.replace('default as _2', 'default as _9'),
      INDEXED_PAGE.replace(ROUTE_MODULE, '/unrelated/PeopleIsland.tsx'),
      INDEXED_PAGE.replace('</div><!--/fresh-island-->', '</div>'),
      INDEXED_PAGE.replace('_3(data);', ''),
    ]
  ) {
    await assertRejects(() => checkIndexedPage(html), Error, 'island marker');
  }
  await assertRejects(
    () => checkIndexedPage(INDEXED_PAGE, '// unrelated'),
    Error,
    'did not contain PeopleIsland',
  );
});
