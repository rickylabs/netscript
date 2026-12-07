/**
 * Authored input is untrusted: module references must stay inside the plugin package, and the
 * top-level definition is read as data, never through accessors.
 */
import { assertEquals, assertThrows } from '@std/assert';
import { ContributionContractError, defineFrontend, type FrontendDefinition } from '../mod.ts';

const route = {
  kind: 'route',
  id: 'jobs',
  apiMajor: 1,
  title: 'Jobs',
  routePattern: '/jobs',
  loaderExport: './frontend/loaders/jobs',
} as const;
const zone = {
  kind: 'zone',
  id: 'run-jobs',
  apiMajor: 1,
  title: 'Jobs for this run',
  zone: 'run.detail.panels/v1',
  viewExport: './frontend/zones/run-jobs',
} as const;
const island = {
  kind: 'island',
  id: 'job-table',
  apiMajor: 1,
  title: 'Job table',
  moduleSpec: './frontend/islands/job-table',
} as const;
const a2uiCatalog = {
  kind: 'a2ui-catalog',
  id: 'cards',
  apiMajor: 1,
  title: 'Cards Catalog',
  catalogUri: 'a2ui://workers/cards/v1',
  catalogSchemaExport: './a2ui/catalog',
} as const;
const mcpAppResource = {
  kind: 'mcp-app-resource',
  id: 'editor',
  apiMajor: 1,
  title: 'Diagram Editor',
  resourceUri: 'ui://workers/editor',
  htmlAssetExport: './mcp-apps/editor',
} as const;

/** Authored module references that escape the package, are not paths, or hide an escape. */
const UNSAFE_MODULE_REFS: readonly unknown[] = [
  './../x',
  './a/../../x',
  './',
  './a/./b',
  './a//b',
  './a\\b',
  './a\0b',
  './%2e%2e/x',
  './%2E%2E/x',
  './a%2fb',
  './a%2Fb',
  './a%5cb',
  './a%5Cb',
  'https://cdn.example.test/x.js',
  '../../etc/passwd',
  '/etc/passwd',
  'frontend/loaders/jobs',
  '',
  42,
  null,
  // Double encoding and encoded NUL survive a single decode.
  './%252e%252e/x',
  './%252e%252e%252fetc/passwd',
  './a%252fb',
  './a%255cb',
  './a%00b',
  // Query and fragment suffixes are not module paths (`?url` CSS imports are forbidden).
  './frontend/view.css?url',
  './frontend/view#../x',
  // Compatibility forms that NFKC-normalize to a dot, a slash or a backslash, and other non-ASCII.
  './\uFF0E\uFF0E/x',
  './a\uFF0Fb',
  './a\uFF3Cb',
  './\u2024\u2024/x',
  './caf\u00e9.css',
  // Control characters, whitespace, drive colons, quotes and backticks.
  './a\nb',
  './a\rb',
  './a\tb',
  './a\x7fb',
  './.. ',
  './ ..',
  './a b',
  './C:/Windows/win.ini',
  "./a'b",
  './a"b',
  './a`b',
  // Segments that end in a dot, which Windows strips.
  './a./b',
  './a/b.',
  './...',
];

/** Every module-reference field, with the group and base contribution that carries it. */
const MODULE_REF_FIELDS = [
  { group: 'routes', base: route, field: 'loaderExport', list: false },
  { group: 'routes', base: route, field: 'viewExport', list: false },
  { group: 'routes', base: route, field: 'cssExports', list: true },
  { group: 'zones', base: zone, field: 'loaderExport', list: false },
  { group: 'zones', base: zone, field: 'viewExport', list: false },
  { group: 'zones', base: zone, field: 'cssExports', list: true },
  { group: 'islands', base: island, field: 'moduleSpec', list: false },
  { group: 'islands', base: island, field: 'cssExports', list: true },
  { group: 'a2uiCatalogs', base: a2uiCatalog, field: 'catalogSchemaExport', list: false },
  { group: 'a2uiCatalogs', base: a2uiCatalog, field: 'macroExport', list: false },
  { group: 'a2uiCatalogs', base: a2uiCatalog, field: 'rendererExport', list: false },
  { group: 'mcpAppResources', base: mcpAppResource, field: 'htmlAssetExport', list: false },
] as const;

function expectInvalid(run: () => unknown, label: string): void {
  const error = assertThrows(run, ContributionContractError, undefined, label);
  assertEquals(error.code, 'invalid-contribution', label);
}

function define(definition: Record<string, unknown>): unknown {
  return defineFrontend(definition as unknown as FrontendDefinition);
}

Deno.test('module refs: every field rejects references that escape or obscure the package path', () => {
  for (const { group, base, field, list } of MODULE_REF_FIELDS) {
    for (const ref of UNSAFE_MODULE_REFS) {
      const contribution = { ...base, [field]: list ? [ref] : ref };
      expectInvalid(
        () => define({ pluginKind: 'workers', [group]: [contribution] }),
        `${group}.${field} = ${JSON.stringify(ref)}`,
      );
    }
  }
});

Deno.test('module refs: list fields must be arrays, and safe references are accepted', () => {
  for (const { group, base, field, list } of MODULE_REF_FIELDS) {
    if (!list) continue;
    expectInvalid(
      () => define({ pluginKind: 'workers', [group]: [{ ...base, [field]: './a.css' }] }),
      `${group}.${field} as a string`,
    );
  }
  const envelope = defineFrontend({
    pluginKind: 'workers',
    routes: [{
      kind: 'route',
      id: 'jobs',
      apiMajor: 1,
      title: 'Jobs',
      routePattern: '/jobs',
      loaderExport: './frontend/loaders/jobs.ts',
      viewExport: './frontend/routes/jobs',
      cssExports: ['./frontend/routes/jobs.css', './frontend/v1.2/theme.css'],
    }],
  });
  assertEquals(envelope.contributions.length, 1);
});

Deno.test('module refs: Fresh route file names are accepted on every field', () => {
  const freshRefs = [
    './routes/(admin)/[id].tsx',
    './routes/[...slug].tsx',
    './frontend/@scope/view_v2-final.ts',
    './routes/_layout.tsx',
    './frontend/a.b.c/index.module.css',
  ];
  for (const { group, base, field, list } of MODULE_REF_FIELDS) {
    for (const ref of freshRefs) {
      const envelope = define({
        pluginKind: 'workers',
        [group]: [{ ...base, [field]: list ? [ref] : ref }],
      });
      assertEquals(
        (envelope as { contributions: unknown[] }).contributions.length,
        1,
        `${group}.${field} = ${ref}`,
      );
    }
  }
});

Deno.test('definition: top-level accessors are never invoked', () => {
  let reads = 0;
  const definition = {
    get pluginKind() {
      reads++;
      return 'workers';
    },
  };
  expectInvalid(() => define(definition), 'accessor pluginKind');
  assertEquals(reads, 0);
});

Deno.test('definition: contribution groups must be arrays', () => {
  for (
    const group of [
      'routes',
      'zones',
      'descriptors',
      'islands',
      'nav',
      'procedures',
      'a2uiCatalogs',
      'mcpAppResources',
    ]
  ) {
    for (const value of [5, 'routes', new Set([route]), { 0: route, length: 1 }, null]) {
      expectInvalid(() => define({ pluginKind: 'workers', [group]: value }), `${group}`);
    }
  }
});

Deno.test('definition: requires is a plain object of non-empty string lists', () => {
  const invalid: readonly unknown[] = [
    5,
    null,
    'getJob',
    ['getJob'],
    { procedures: 'getJob' },
    { procedures: [''] },
    { procedures: [5] },
    { ports: 123 },
    { ports: 'principal' },
    { ports: [''] },
    { ports: [null] },
  ];
  for (const requires of invalid) {
    expectInvalid(
      () => define({ pluginKind: 'workers', requires }),
      `requires = ${JSON.stringify(requires)}`,
    );
  }
  const envelope = defineFrontend({
    pluginKind: 'workers',
    requires: { ports: ['principal'], procedures: ['getJob'] },
  });
  assertEquals(envelope.requires, { ports: ['principal'], procedures: ['getJob'] });
});

Deno.test('definition: island maxJsKb is a finite non-negative number when present', () => {
  for (const maxJsKb of [-1, Number.NaN, '8', null, Number.POSITIVE_INFINITY]) {
    expectInvalid(
      () => define({ pluginKind: 'workers', islands: [{ ...island, maxJsKb }] }),
      `maxJsKb = ${String(maxJsKb)}`,
    );
  }
  const envelope = defineFrontend({ pluginKind: 'workers', islands: [{ ...island, maxJsKb: 0 }] });
  assertEquals(envelope.contributions.length, 1);
});
