import { assertEquals, assertStringIncludes } from '@std/assert';
import {
  collectFrontendPointers,
  deriveFrontendHandshakes,
  formatFrontendHandshakes,
  frontendModuleSpecifier,
  parseFrontendHandshakeCache,
  renderFrontendHandshakeCache,
  sameFrontendHandshakes,
} from './frontend-handshake.ts';

const app1 = { contract: { family: 'app', major: 1 } };
const devtools1 = { contract: { family: 'devtools', major: 1 } };

Deno.test('deriveFrontendHandshakes reads a single envelope default export', () => {
  assertEquals(deriveFrontendHandshakes({ default: app1 }), {
    ok: true,
    handshakes: [{ family: 'app', major: 1 }],
  });
});

Deno.test('deriveFrontendHandshakes de-duplicates and sorts sibling envelopes', () => {
  const result = deriveFrontendHandshakes({
    default: [devtools1, app1, { ...app1, id: 'second' }, {
      contract: { family: 'app', major: 2 },
    }],
  });
  assertEquals(result, {
    ok: true,
    handshakes: [
      { family: 'app', major: 1 },
      { family: 'app', major: 2 },
      { family: 'devtools', major: 1 },
    ],
  });
});

for (
  const [name, namespace] of [
    ['no default export', { envelopes: [app1] }],
    ['an empty envelope list', { default: [] }],
    ['an envelope without a contract', { default: [{ kind: 'route' }] }],
    ['a non-integer major', { default: [{ contract: { family: 'app', major: 1.5 } }] }],
    ['a zero major', { default: [{ contract: { family: 'app', major: 0 } }] }],
    ['an empty family', { default: [{ contract: { family: '', major: 1 } }] }],
    ['a non-object namespace', null],
  ] as const
) {
  Deno.test(`deriveFrontendHandshakes rejects ${name}`, () => {
    assertEquals(deriveFrontendHandshakes(namespace).ok, false);
  });
}

Deno.test('collectFrontendPointers validates each installed manifest pointer', () => {
  const collected = collectFrontendPointers([
    {
      path: '/p/plugins/zeta/scaffold.plugin.json',
      value: { name: '@acme/zeta', frontend: { export: './frontend', framework: 'fresh' } },
    },
    { path: '/p/plugins/plain/scaffold.plugin.json', value: { name: '@acme/plain' } },
    {
      path: '/p/plugins/bad/scaffold.plugin.json',
      value: { name: '@acme/bad', frontend: { export: '/abs', framework: 'fresh', major: 1 } },
    },
    {
      path: '/p/plugins/unnamed/scaffold.plugin.json',
      value: { frontend: { export: './ui', framework: 'fresh' } },
    },
  ]);

  assertEquals(collected.pointers.map((entry) => [entry.pluginName, entry.moduleSpecifier]), [
    ['@acme/zeta', '@acme/zeta/frontend'],
    ['unnamed', 'unnamed/ui'],
  ]);
  assertEquals(collected.problems.length, 1);
  assertEquals(collected.problems[0]?.pluginName, '@acme/bad');
  assertStringIncludes(collected.problems[0]?.message ?? '', '@acme/bad');
  assertEquals(collected.problems[0]?.issues.length, 2);
});

Deno.test('frontendModuleSpecifier joins the package name with the export subpath', () => {
  assertEquals(
    frontendModuleSpecifier('@acme/plugin-crons', { export: './frontend', framework: 'fresh' }),
    '@acme/plugin-crons/frontend',
  );
});

Deno.test('handshake cache renders deterministically and parses back', () => {
  const rendered = renderFrontendHandshakeCache({
    schemaVersion: 1,
    plugins: {
      '@acme/zeta': {
        export: './frontend',
        framework: 'fresh',
        handshakes: [{ family: 'devtools', major: 1 }, { family: 'app', major: 1 }],
      },
      '@acme/alpha': {
        export: './ui',
        framework: 'fresh',
        handshakes: [{ family: 'app', major: 2 }],
      },
    },
  });
  assertEquals(rendered.endsWith('\n'), true);
  assertEquals(Object.keys(JSON.parse(rendered).plugins), ['@acme/alpha', '@acme/zeta']);
  const parsed = parseFrontendHandshakeCache(rendered);
  assertEquals(parsed?.plugins['@acme/zeta']?.handshakes, [
    { family: 'app', major: 1 },
    { family: 'devtools', major: 1 },
  ]);
  assertEquals(renderFrontendHandshakeCache(parsed!), rendered);
});

Deno.test('parseFrontendHandshakeCache rejects malformed caches', () => {
  assertEquals(parseFrontendHandshakeCache('not json'), undefined);
  assertEquals(parseFrontendHandshakeCache('{"schemaVersion":2,"plugins":{}}'), undefined);
  assertEquals(
    parseFrontendHandshakeCache(
      '{"schemaVersion":1,"plugins":{"x":{"export":"./f","framework":"react","handshakes":[]}}}',
    ),
    undefined,
  );
});

Deno.test('handshake comparison and formatting', () => {
  assertEquals(
    sameFrontendHandshakes([{ family: 'app', major: 1 }], [{ family: 'app', major: 1 }]),
    true,
  );
  assertEquals(
    sameFrontendHandshakes([{ family: 'app', major: 1 }], [{ family: 'app', major: 2 }]),
    false,
  );
  assertEquals(formatFrontendHandshakes([]), '(none)');
  assertEquals(
    formatFrontendHandshakes([{ family: 'app', major: 1 }, { family: 'devtools', major: 1 }]),
    'app@1, devtools@1',
  );
});
