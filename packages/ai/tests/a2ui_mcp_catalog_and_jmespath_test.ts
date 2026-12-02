import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import { compileExpress, generateA2uiPromptSnippet } from '../src/a2ui/express/mod.ts';
import {
  A2UI_MCP_CATALOG_ID,
  A2UI_MEDIA_TYPE,
  type CallMcpToolPayload,
  createA2uiMcpResource,
  createA2uiToolResource,
  createMcpCatalogFunctionRuntime,
  decodeMcpAppHtmlContent,
  evaluateJmespath,
  extractA2uiMcpResources,
  isJmesTruthy,
  JmespathError,
  MCP_CATALOG_DEFINITION,
  safeRegexCapture,
} from '../src/a2ui/mcp/mod.ts';

Deno.test('JMESPath evaluator passes official spec compliance vectors and all 26 standard functions', () => {
  // Truthiness: 0 is truthy in JMESPath!
  assertEquals(isJmesTruthy(0), true);
  assertEquals(isJmesTruthy(''), false);
  assertEquals(isJmesTruthy([]), false);
  assertEquals(isJmesTruthy({}), false);
  assertEquals(isJmesTruthy(false), false);
  assertEquals(isJmesTruthy(null), false);

  const sample = {
    a: { b: { c: [10, 20, 30, 40] } },
    items: [
      { id: 1, state: 'open', score: 3, tags: ['x', 'y'], nested: { k: 'a' } },
      { id: 2, state: 'closed', score: 1, tags: ['z'], nested: { k: 'b' } },
      { id: 3, state: 'open', score: 2, tags: ['w'], nested: { k: 'c' } },
    ],
    matrix: [[1, 2], [3, [4]]],
    mapObj: { first: { v: 1 }, second: { v: 2 } },
    zero: 0,
  };

  // Subexpressions, indexing, slices, negative indices, flatten, wildcards, pipe stops projection
  assertEquals(evaluateJmespath('a.b.c[-1]', sample), 40);
  assertEquals(evaluateJmespath('a.b.c[1:3]', sample), [20, 30]);
  assertEquals(evaluateJmespath('a.b.c[::-2]', sample), [40, 20]);
  assertEquals(evaluateJmespath('matrix[]', sample), [1, 2, 3, [4]]);
  assertEquals(evaluateJmespath('items[*].nested.k', sample), ['a', 'b', 'c']);
  assertEquals(evaluateJmespath('items[*].nested.k | [0]', sample), 'a');
  assertEquals(evaluateJmespath('mapObj.*.v | sort(@)', sample), [1, 2]);
  assertEquals(evaluateJmespath('zero || `99`', sample), 0); // 0 is truthy
  assertEquals(evaluateJmespath('missing || `42`', sample), 42);
  assertEquals(evaluateJmespath('zero && `7`', sample), 7);
  assertEquals(evaluateJmespath('!zero', sample), false);
  assertEquals(evaluateJmespath("'a' < 'b'", sample), null); // < only compares numbers per spec
  assertEquals(evaluateJmespath('`1` < `2`', sample), true);
  assertEquals(evaluateJmespath("`1` == '1'", sample), false);

  // Official A2UI MCP Catalog README examples: filter + multiselect hash with quoted pointer key
  assertEquals(
    evaluateJmespath(
      '{"/issues": items[?state == \'open\'].{number: to_string(id), key: nested.k}}',
      sample,
    ),
    {
      '/issues': [
        { number: '1', key: 'a' },
        { number: '3', key: 'c' },
      ],
    },
  );
  assertEquals(
    evaluateJmespath(
      '{"/results": [?@ != `null`].{title: [0], url: [1]}}',
      [['Docs', 'https://acme.example'], null, ['Guide', 'https://acme.example/g']],
    ),
    {
      '/results': [
        { title: 'Docs', url: 'https://acme.example' },
        { title: 'Guide', url: 'https://acme.example/g' },
      ],
    },
  );

  // All 26 standard JMESPath functions
  assertEquals(evaluateJmespath('abs(`-7`)', {}), 7);
  assertEquals(evaluateJmespath('avg(`[2, 4, 6]`)', {}), 4);
  assertEquals(evaluateJmespath('avg(`[]`)', {}), null);
  assertEquals(evaluateJmespath("contains('netscript', 'script')", {}), true);
  assertEquals(evaluateJmespath('contains(`[1, 2]`, `2`)', {}), true);
  assertEquals(evaluateJmespath('ceil(`1.2`)', {}), 2);
  assertEquals(evaluateJmespath("ends_with('hello.ts', '.ts')", {}), true);
  assertEquals(evaluateJmespath('floor(`1.9`)', {}), 1);
  assertEquals(evaluateJmespath('join(\', \', `["a", "b"]`)', {}), 'a, b');
  assertEquals(evaluateJmespath('keys(`{"b":1,"a":2}`) | sort(@)', {}), ['a', 'b']);
  assertEquals(evaluateJmespath("length('a🚀b')", {}), 3);
  assertEquals(evaluateJmespath('map(&id, items)', sample), [1, 2, 3]);
  assertEquals(evaluateJmespath('max(`[3, 9, 1]`)', {}), 9);
  assertEquals(evaluateJmespath('min(`[3, 9, 1]`)', {}), 1);
  assertEquals(evaluateJmespath('max_by(items, &score).id', sample), 1);
  assertEquals(evaluateJmespath('min_by(items, &score).id', sample), 2);
  assertEquals(evaluateJmespath('merge(`{"a":1}`, `{"b":2,"a":3}`)', {}), { a: 3, b: 2 });
  assertEquals(evaluateJmespath('not_null(`null`, `null`, `5`, `6`)', {}), 5);
  assertEquals(evaluateJmespath("reverse('a🚀b')", {}), 'b🚀a');
  assertEquals(evaluateJmespath('reverse(`[1, 2, 3]`)', {}), [3, 2, 1]);
  assertEquals(evaluateJmespath('sort(`[3, 1, 2]`)', {}), [1, 2, 3]);
  assertEquals(evaluateJmespath('sort_by(items, &score)[*].id', sample), [2, 3, 1]);
  assertEquals(evaluateJmespath("starts_with('netscript', 'net')", {}), true);
  assertEquals(evaluateJmespath('sum(`[1, 2, 3]`)', {}), 6);
  assertEquals(evaluateJmespath('sum(`[]`)', {}), 0);
  assertEquals(evaluateJmespath('to_array(`5`)', {}), [5]);
  assertEquals(evaluateJmespath('to_array(`[5]`)', {}), [5]);
  assertEquals(evaluateJmespath('to_string(`42`)', {}), '42');
  assertEquals(evaluateJmespath("to_number('3.5')", {}), 3.5);
  assertEquals(evaluateJmespath("to_number('nope')", {}), null);
  assertEquals(evaluateJmespath('type(`{"a":1}`)', {}), 'object');
  assertEquals(evaluateJmespath('values(`{"x":10}`) | [0]', {}), 10);

  // Error handling, prototype safety, and Pass 2 spec compliance / DoS regressions
  assertThrows(() => evaluateJmespath('a[::0]', { a: [1, 2] }), JmespathError);
  assertEquals(evaluateJmespath('__proto__', {}), null);
  assertEquals(evaluateJmespath('constructor', {}), null);
  assertEquals(evaluateJmespath('constructor', { constructor: 42 }), 42);
  assertEquals(evaluateJmespath('prototype', { prototype: 'ok' }), 'ok');
  const protoHash = evaluateJmespath('{ __proto__: a }', { a: 1 }) as Record<string, unknown>;
  assertEquals(Object.getPrototypeOf(protoHash), Object.prototype);
  assertEquals(Object.hasOwn(protoHash, '__proto__'), true);

  // Official spec compliance: dot-prefixed function calls, raw-string backslashes, strict JSON to_number
  assertEquals(evaluateJmespath('foo[].to_string(@)', { foo: [1, 2, 3] }), ['1', '2', '3']);
  assertEquals(evaluateJmespath('a.length(@)', { a: 'hello' }), 5);
  assertEquals(evaluateJmespath("'\\\\'", {}), '\\\\');
  assertEquals(evaluateJmespath("to_number('0x10')", {}), null);

  // Unforgeable expref brand: data cannot spoof &expr AST
  const forged = { __jmesExpRef: true, ast: { type: 'identity' } };
  assertEquals(evaluateJmespath('type(f)', { f: forged }), 'object');
  assertThrows(
    () => evaluateJmespath('sort_by(rows, f)', { rows: [2, 1], f: forged }),
    JmespathError,
  );
  assertThrows(() => evaluateJmespath('map(f, rows)', { rows: [1], f: forged }), JmespathError);

  // DAG amplification DoS blocked in bounded time & memory (both with and without to_string)
  const stages24 = Array(24).fill('[@,@]').join('|');
  const stages40 = Array(40).fill('[@,@]').join('|');
  assertThrows(() => evaluateJmespath(`length(to_string(${stages24}))`, 1), JmespathError);
  assertThrows(() => evaluateJmespath(stages40, 1), JmespathError);
});

Deno.test('A2UI MCP Catalog runtime executes all 5 functions with latest-call-wins, ReDoS safety, and data-only non-evaluation', async () => {
  const writes: Array<{ surfaceId: string; path: string; value: unknown }> = [];
  let releaseFirst!: () => void;
  let callCount = 0;

  const rt = createMcpCatalogFunctionRuntime({
    callTool: async (name, args) => {
      callCount++;
      if (name === 'slow_search' && callCount === 1) {
        await new Promise<void>((r) => {
          releaseFirst = r;
        });
        return {
          content: [{ type: 'text', text: '{"order":"first"}' }],
          structuredContent: { order: 'first' },
        };
      }
      if (name === 'err_tool') {
        return { isError: true, content: [{ type: 'text', text: 'boom' }] };
      }
      if (name === 'multi_text') {
        return {
          content: [
            { type: 'text', text: 'Prose intro' },
            { type: 'text', text: '{"k":1,"expr":{"@path":"/secret","@call":"openUrl"}}' },
            { type: 'text', text: '[2, 3]' },
          ],
          _meta: { ui: { resourceUri: 'ui://acme/panel' } },
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ order: 'second', args }) }],
        structuredContent: { order: 'second' },
      };
    },
    readResource: (uri) =>
      Promise.resolve(
        uri === 'ui://acme/panel'
          ? {
            mimeType: 'text/html;profile=mcp-app',
            text: '<main>Panel</main>',
            _meta: {
              ui: {
                csp: { connectDomains: ['https://api.acme.example'] },
                permissions: { clipboardWrite: true },
              },
            },
          }
          : undefined,
      ),
    onDataModelWrite: (surfaceId, path, value) => writes.push({ surfaceId, path, value }),
  });

  // 1. Latest-call-wins race guard on targetDataPath
  const slowP = rt.invoke(
    'callMcpTool',
    { name: 'slow_search', targetDataPath: '/search' },
    { dataModel: {}, surfaceId: 's1' },
  );
  const fastRes = await rt.invoke(
    'callMcpTool',
    { name: 'slow_search', arguments: { q: 'fast' }, targetDataPath: '/search' },
    { dataModel: {}, surfaceId: 's1' },
  ) as CallMcpToolPayload;
  assertEquals(fastRes.structuredContent, { order: 'second' });
  releaseFirst();
  await slowP;
  // ONLY the second (newer) call wrote to /search!
  assertEquals(writes.length, 1);
  assertEquals((writes[0]!.value as CallMcpToolPayload).structuredContent, { order: 'second' });

  // 2. isError fails the call and writes nothing
  await assertRejects(
    () =>
      rt.invoke(
        'callMcpTool',
        { name: 'err_tool', targetDataPath: '/errTarget' },
        { dataModel: {}, surfaceId: 's1' },
      ),
    Error,
    'boom',
  );
  assertEquals(writes.length, 1);

  // 3. Multi-block JSON extraction, ui:// resource fetch, and data-only non-evaluation of @path/@call
  const multiRes = await rt.invoke(
    'callMcpTool',
    { name: 'multi_text' },
    { dataModel: {}, surfaceId: 's1' },
  ) as CallMcpToolPayload;
  assertEquals(multiRes.json, [{ k: 1, expr: { '@path': '/secret', '@call': 'openUrl' } }, [2, 3]]);
  assertEquals(multiRes.resourceUri, 'ui://acme/panel');
  assertEquals(multiRes.html, '<main>Panel</main>');
  assertEquals(multiRes.csp, { connectDomains: ['https://api.acme.example'] });
  assertEquals(multiRes.permissions, { clipboardWrite: {} });

  // transformData keeps @path/@call inside tool output strictly as inert data!
  const inert = rt.invokeSync(
    'transformData',
    { jmespath: 'json[0].expr', data: multiRes },
    { dataModel: { secret: 'TOP-SECRET' } },
  );
  assertEquals(inert, { '@path': '/secret', '@call': 'openUrl' });

  // 4. updateDataModel (absolute + template-relative)
  rt.invokeSync(
    'updateDataModel',
    { updates: { '/title': 'Updated', status: 'done' } },
    { dataModel: { items: [{}] }, surfaceId: 's1', scopes: [{ basePath: '/items/0', index: 0 }] },
  );
  assertEquals(writes[1], { surfaceId: 's1', path: '/title', value: 'Updated' });
  assertEquals(writes[2], { surfaceId: 's1', path: '/items/0/status', value: 'done' });

  // 5. split (string, string[], empty separator code points)
  assertEquals(rt.invokeSync('split', { value: 'a,b,c', separator: ',' }, { dataModel: {} }), [
    'a',
    'b',
    'c',
  ]);
  assertEquals(rt.invokeSync('split', { value: 'a🚀b', separator: '' }, { dataModel: {} }), [
    'a',
    '🚀',
    'b',
  ]);
  assertEquals(
    rt.invokeSync('split', { value: ['x:1', 'y:2'], separator: ':' }, { dataModel: {} }),
    [['x', '1'], ['y', '2']],
  );

  // 6. regexCapture (capture groups, unmatched optional -> "", null on miss, array input, ReDoS immune)
  assertEquals(
    rt.invokeSync(
      'regexCapture',
      { value: 'Title: Hello\nURL: https://acme.example', pattern: '^Title: (.*)\\nURL: (.*)' },
      { dataModel: {} },
    ),
    ['Hello', 'https://acme.example'],
  );
  assertEquals(safeRegexCapture('order-42', 'order-(\\d+)(?:-([a-z]+))?'), ['42', '']);
  assertEquals(safeRegexCapture('nope', 'order-(\\d+)'), null);
  assertEquals(
    rt.invokeSync(
      'regexCapture',
      { value: ['id=1', 'miss', 'id=2'], pattern: 'id=(\\d+)' },
      { dataModel: {} },
    ),
    [['1'], null, ['2']],
  );
  const t0 = performance.now();
  assertEquals(safeRegexCapture(`${'a'.repeat(30)}!`, '(a+)+$'), null);
  assertEquals(performance.now() - t0 < 200, true);
  // ECMAScript 'u' capture-reset, empty-iteration, \cJ, surrogate-pair, and array total budget checks
  assertEquals(safeRegexCapture('ab', '(?:(a)|b)+'), ['']);
  assertEquals(safeRegexCapture('ba1', '(((a*)??(b))??){1,2}'), ['b', 'b', '', 'b']);
  assertEquals(safeRegexCapture('\n', '(\\cJ)'), ['\n']);
  assertEquals(safeRegexCapture('😀', '(\\uD83D\\uDE00)'), ['😀']);
  assertThrows(() =>
    rt.invokeSync('regexCapture', {
      value: Array.from({ length: 10 }, () => 'a'.repeat(3000)),
      pattern: '(a+)',
    }, { dataModel: {} })
  );
  assertThrows(() => safeRegexCapture('aa', '(a)\\1'), Error, 'backreferences');
  assertThrows(() => safeRegexCapture('a', '(?=a)'), Error, 'Lookarounds');
  assertThrows(() => safeRegexCapture('a', '(?<x>a)'), Error, 'named groups');
  assertThrows(() => safeRegexCapture('a', '\\p{L}'), Error, 'Unicode property');
});

Deno.test('A2UI-over-MCP resources and McpApp catalog schema honor result-level override precedence', () => {
  const msg = {
    version: '1.0' as const,
    createSurface: {
      surfaceId: 'mcp-s1',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['widget'] },
        {
          id: 'widget',
          component: 'McpApp',
          '@catalogId': A2UI_MCP_CATALOG_ID,
          htmlContent: 'url_encoded:%3Cdiv%3EHi%3C%2Fdiv%3E',
          title: 'Demo App',
        },
      ],
    },
  };
  const store = createA2uiSurfaceStore({
    catalogs: [BASIC_CATALOG_DEFINITION, MCP_CATALOG_DEFINITION],
  });
  assertEquals(store.processMessage(msg).ok, true);
  assertEquals(decodeMcpAppHtmlContent('url_encoded:%3Cdiv%3EHi%3C%2Fdiv%3E'), '<div>Hi</div>');

  const res = createA2uiMcpResource({ uri: 'a2ui://acme/draft', messages: [msg] });
  assertEquals(res.mimeType, A2UI_MEDIA_TYPE);
  const embedded = createA2uiToolResource({ uri: 'a2ui://acme/override', messages: [msg] });

  // Result-level embedded resource overrides tool-level default
  const extractedOverride = extractA2uiMcpResources(
    { content: [embedded] },
    { toolDefaultResourceUri: 'a2ui://acme/default' },
  );
  assertEquals(extractedOverride.length, 1);
  assertEquals(extractedOverride[0]!.uri, 'a2ui://acme/override');
  assertEquals(extractedOverride[0]!.source, 'result-embedded');
  assertEquals(extractedOverride[0]!.messages?.length, 1);

  // Without result-level resource, falls back to tool-level default
  const extractedFallback = extractA2uiMcpResources(
    { content: [{ type: 'text', text: 'ok' }] },
    { toolDefaultResourceUri: 'a2ui://acme/default' },
  );
  assertEquals(extractedFallback.length, 1);
  assertEquals(extractedFallback[0]!.uri, 'a2ui://acme/default');
  assertEquals(extractedFallback[0]!.source, 'tool-default');
});

Deno.test('MCP_CATALOG_DEFINITION supports Express positional compilation and prompt generation', () => {
  const catalogs = [BASIC_CATALOG_DEFINITION, MCP_CATALOG_DEFINITION];
  const prompt = generateA2uiPromptSnippet(catalogs);
  assertEquals(prompt.includes('callMcpTool'), true);
  assertEquals(prompt.includes('transformData'), true);
  assertEquals(prompt.includes('McpApp'), true);

  const msgs = compileExpress(
    `
      surface("mcp-express")
      root = Column([
        Text(transformData("user.name", $/payload)),
        McpApp(htmlContent="<div>Widget</div>", title="Stats"),
      ])
      $/payload = { user: { name: "Ada" } }
    `,
    catalogs,
  );
  const store = createA2uiSurfaceStore({ catalogs });
  assertEquals(store.processMessages(msgs).ok, true);
  const surface = store.getSurface('mcp-express');
  assertEquals(surface?.components.get('root_children_1')?.['@catalogId'], A2UI_MCP_CATALOG_ID);

  // Bounded non-nullable quantifiers above 30 (e.g. {1,64}, {1,100}) succeed without hitting the
  // nullable optional-repeat limit.
  assertEquals(safeRegexCapture('user@example.com', '^([^@]{1,64})@(.+)$'), [
    'user',
    'example.com',
  ]);
  assertEquals(safeRegexCapture('1'.repeat(35), '^(\\d{1,40})$'), ['1'.repeat(35)]);
  assertEquals(safeRegexCapture('9'.repeat(100), '^(\\d{1,100})$'), ['9'.repeat(100)]);
});
