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
  for (const group of ['routes', 'zones', 'descriptors', 'islands', 'nav', 'procedures']) {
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
