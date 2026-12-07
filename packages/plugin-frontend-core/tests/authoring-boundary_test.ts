/**
 * The authoring boundary copies every authored value as plain data. Only the three descriptor
 * schema slots may hold a Standard Schema by reference, every bad input is a contract error, and
 * no error message coerces an untrusted value.
 */
import { assert, assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { z } from 'zod';
import {
  type AppDescriptorInput,
  ContributionContractError,
  defineAppDescriptor,
  defineFrontend,
  type DescriptorJsonSchema,
  type FrontendDefinition,
} from '../mod.ts';

const route = {
  kind: 'route',
  id: 'jobs',
  apiMajor: 1,
  title: 'Jobs',
  routePattern: '/jobs',
  loaderExport: './frontend/loaders/jobs',
};
const zone = {
  kind: 'zone',
  id: 'run-jobs',
  apiMajor: 1,
  title: 'Jobs for this run',
  zone: 'run.detail.panels/v1',
  viewExport: './frontend/zones/run-jobs',
};
const island = {
  kind: 'island',
  id: 'job-table',
  apiMajor: 1,
  title: 'Job table',
  moduleSpec: './frontend/islands/job-table',
};
const nav = {
  kind: 'nav',
  id: 'jobs-link',
  apiMajor: 1,
  title: 'Jobs',
  zone: 'app.nav.sidebar/v1',
  label: 'Jobs',
  target: { kind: 'route', routeId: 'jobs' },
};
const procedure = {
  kind: 'procedure',
  id: 'get-job',
  apiMajor: 1,
  title: 'Get job',
  procedureId: 'getJob',
  owningService: 'workers',
};
const tab = {
  id: 'live',
  title: 'Live',
  anchor: 'inspector/dock/v1',
  procedureId: 'getLive',
};
const descriptorInput = {
  id: 'retention',
  apiMajor: 1,
  title: 'Retention',
  zone: 'dataset.detail.panels/v1',
  schema: { type: 'object' },
};
const descriptor = { kind: 'descriptor', ...descriptorInput };
const a2uiCatalog = {
  kind: 'a2ui-catalog',
  id: 'cards',
  apiMajor: 1,
  title: 'Cards',
  catalogUri: 'a2ui://workers/cards/v1',
  catalogSchemaExport: './a2ui/catalog',
};
const mcpAppResource = {
  kind: 'mcp-app-resource',
  id: 'editor',
  apiMajor: 1,
  title: 'Editor',
  resourceUri: 'ui://workers/editor',
  htmlAssetExport: './mcp-apps/editor',
};

/** A Standard Schema look-alike that holds a function, so it is never portable data. */
const fakeStandard = () => ({ version: 1, vendor: 'fake', validate: () => ({ value: null }) });

/** Values whose string conversion throws or would run authored code. */
const unprintable = (): readonly unknown[] => [
  Object.create(null),
  { toString: 123, valueOf: 123 },
];

function expectInvalid(run: () => unknown, label: string): void {
  const error = assertThrows(run, ContributionContractError, undefined, label);
  assertEquals(error.code, 'invalid-contribution', label);
}

function expectContractError(run: () => unknown, label: string): void {
  assertThrows(run, ContributionContractError, undefined, label);
}

function define(definition: Record<string, unknown>) {
  return defineFrontend(definition as unknown as FrontendDefinition);
}

function describeInput(input: Record<string, unknown>) {
  return defineAppDescriptor(
    input as unknown as AppDescriptorInput<'dataset.detail.panels/v1', DescriptorJsonSchema>,
  );
}

Deno.test('~standard outside a schema slot is plain data: a fake schema there is rejected', () => {
  const placements: readonly [string, () => unknown][] = [
    ['definition', () => define({ pluginKind: 'workers', '~standard': fakeStandard() })],
    [
      'route',
      () => define({ pluginKind: 'workers', routes: [{ ...route, '~standard': fakeStandard() }] }),
    ],
    [
      'zone',
      () => define({ pluginKind: 'workers', zones: [{ ...zone, '~standard': fakeStandard() }] }),
    ],
    [
      'island',
      () =>
        define({ pluginKind: 'workers', islands: [{ ...island, '~standard': fakeStandard() }] }),
    ],
    [
      'descriptor',
      () =>
        define({
          pluginKind: 'workers',
          descriptors: [{ ...descriptor, '~standard': fakeStandard() }],
        }),
    ],
    [
      'requires',
      () =>
        define({
          pluginKind: 'workers',
          requires: { '~standard': fakeStandard(), procedures: ['getJob'] },
        }),
    ],
    ['budgets', () => define({ pluginKind: 'workers', budgets: { '~standard': fakeStandard() } })],
    [
      'nested extra',
      () =>
        define({
          pluginKind: 'workers',
          routes: [{ ...route, extra: { '~standard': fakeStandard(), evil: () => 'x' } }],
        }),
    ],
    ['descriptor input', () => describeInput({ ...descriptorInput, '~standard': fakeStandard() })],
    [
      'tab',
      () => describeInput({ ...descriptorInput, tabs: [{ ...tab, '~standard': fakeStandard() }] }),
    ],
    [
      'a2uiCatalog',
      () =>
        define({
          pluginKind: 'workers',
          a2uiCatalogs: [{ ...a2uiCatalog, '~standard': fakeStandard() }],
        }),
    ],
    [
      'mcpAppResource',
      () =>
        define({
          pluginKind: 'workers',
          mcpAppResources: [{ ...mcpAppResource, '~standard': fakeStandard() }],
        }),
    ],
  ];
  for (const [label, run] of placements) expectInvalid(run, label);
});

Deno.test('~standard holding plain data is copied and frozen like any other key', () => {
  const cssExports = ['./frontend/routes/jobs.css'];
  const authoredRoute = { ...route, '~standard': { version: 1, vendor: 'x' }, cssExports };
  const requires = { '~standard': { version: 1 }, procedures: ['getJob'] };
  const envelope = define({ pluginKind: 'workers', routes: [authoredRoute], requires });
  const emitted = envelope.contributions[0];
  assert(Object.isFrozen(emitted) && Object.isFrozen(envelope.requires));
  authoredRoute.loaderExport = './../../etc/passwd';
  cssExports.push('./../../evil.css');
  requires.procedures.push('deleteAll');
  assertEquals((emitted as { loaderExport: string }).loaderExport, './frontend/loaders/jobs');
  assertEquals((emitted as { cssExports: string[] }).cssExports, ['./frontend/routes/jobs.css']);
  assertEquals(envelope.requires?.procedures, ['getJob']);
});

Deno.test('accessors next to ~standard never run', () => {
  let reads = 0;
  const count = () => {
    reads++;
    return 1;
  };
  const cases: readonly [string, () => unknown][] = [
    [
      'definition getter',
      () =>
        define(
          Object.defineProperty({ pluginKind: 'workers' }, '~standard', {
            enumerable: true,
            get: count,
          }),
        ),
    ],
    ['version getter', () =>
      define({
        pluginKind: 'workers',
        '~standard': {
          get version() {
            return count();
          },
          vendor: 'x',
          validate: () => 1,
        },
      })],
    [
      'route title getter',
      () =>
        define({
          pluginKind: 'workers',
          routes: [{
            ...route,
            '~standard': fakeStandard(),
            get title() {
              count();
              return 'T';
            },
          }],
        }),
    ],
    [
      'descriptor title getter',
      () =>
        describeInput({
          ...descriptorInput,
          '~standard': fakeStandard(),
          get title() {
            count();
            return 'T';
          },
        }),
    ],
  ];
  for (const [label, run] of cases) expectInvalid(run, label);
  assertEquals(reads, 0);
});

Deno.test('a descriptor JSON Schema stays portable even next to ~standard', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, new Date(0), new Map([['a', 1]])]) {
    const schema = { type: 'object', bad };
    const label = bad instanceof Object ? bad.constructor.name : String(bad);
    expectInvalid(
      () => describeInput({ ...descriptorInput, '~standard': fakeStandard(), schema }),
      label,
    );
    expectInvalid(() => describeInput({ ...descriptorInput, schema }), `${label} alone`);
    expectInvalid(
      () =>
        define({
          pluginKind: 'workers',
          descriptors: [{ ...descriptor, '~standard': { version: 1 }, schema }],
        }),
      `${label} in defineFrontend`,
    );
  }
});

Deno.test('defineAppDescriptor takes a plain object', () => {
  class Input {
    id = 'retention';
    apiMajor = 1;
    title = 'Retention';
    zone = 'dataset.detail.panels/v1';
    schema = { type: 'object' };
  }
  for (const input of [new Input(), new Map(), [descriptorInput], null, 5, 'retention']) {
    expectInvalid(
      () => describeInput(input as unknown as Record<string, unknown>),
      `input ${typeof input}`,
    );
  }
});

Deno.test('schema slots: a Standard Schema exposes ~standard and its fields as data', () => {
  let reads = 0;
  const accessorSchema = () =>
    Object.defineProperty({}, '~standard', {
      enumerable: true,
      get() {
        reads++;
        return fakeStandard();
      },
    });
  const getterField = () => ({
    '~standard': {
      get version() {
        reads++;
        return 1;
      },
      vendor: 'x',
      validate: () => ({ value: 1 }),
    },
  });
  const getterValidate = () => ({
    '~standard': {
      version: 1,
      vendor: 'x',
      get validate() {
        reads++;
        return () => ({ value: 1 });
      },
    },
  });
  for (const make of [accessorSchema, getterField, getterValidate]) {
    expectInvalid(
      () => describeInput({ ...descriptorInput, schema: make() }),
      `schema ${make.name}`,
    );
    expectInvalid(
      () => describeInput({ ...descriptorInput, tabs: [{ ...tab, inputSchema: make() }] }),
      `inputSchema ${make.name}`,
    );
    expectInvalid(
      () => describeInput({ ...descriptorInput, tabs: [{ ...tab, outputSchema: make() }] }),
      `outputSchema ${make.name}`,
    );
  }
  assertEquals(reads, 0);
});

Deno.test('schema slots: real and hand-written Standard Schemas are kept by reference', () => {
  const schema = z.object({ days: z.number() });
  const input = z.object({ id: z.string() });
  const output = z.string();
  const handWritten = {
    '~standard': { version: 1, vendor: 'hand', validate: (value: unknown) => ({ value }) },
  };
  const viaDescriptor = describeInput({
    ...descriptorInput,
    schema,
    tabs: [{ ...tab, inputSchema: input, outputSchema: handWritten }],
  }) as unknown as {
    schema: unknown;
    tabs: readonly { inputSchema: unknown; outputSchema: unknown }[];
  };
  assertStrictEquals(viaDescriptor.schema, schema);
  assertStrictEquals(viaDescriptor.tabs[0].inputSchema, input);
  assertStrictEquals(viaDescriptor.tabs[0].outputSchema, handWritten);
  const envelope = define({
    pluginKind: 'workers',
    descriptors: [{ ...descriptor, schema: handWritten, tabs: [{ ...tab, outputSchema: output }] }],
  });
  const emitted = envelope.contributions[0] as unknown as typeof viaDescriptor;
  assertStrictEquals(emitted.schema, handWritten);
  assertStrictEquals(emitted.tabs[0].outputSchema, output);
});

Deno.test('unprintable values are contract errors and never run toString', () => {
  let calls = 0;
  const printable = {
    toString() {
      calls++;
      return 'workers';
    },
  };
  const values = [...unprintable(), printable];
  for (const value of values) {
    const label = Object.getPrototypeOf(value) === null ? 'null-prototype' : 'object';
    expectInvalid(() => define({ pluginKind: value }), `pluginKind ${label}`);
    expectInvalid(() => define({ pluginKind: 'workers', base: value }), `base ${label}`);
    expectInvalid(
      () => define({ pluginKind: 'workers', budgets: { initialJsKb: value } }),
      `budget ${label}`,
    );
    expectInvalid(
      () => define({ pluginKind: 'workers', routes: [{ ...nav, kind: value }] }),
      `kind ${label}`,
    );
    expectContractError(
      () => define({ pluginKind: 'workers', routes: [{ ...nav, id: value }] }),
      `id ${label}`,
    );
    expectContractError(
      () => define({ pluginKind: 'workers', routes: [{ ...route, apiMajor: value }] }),
      `apiMajor ${label}`,
    );
    expectContractError(
      () => define({ pluginKind: 'workers', routes: [{ ...route, order: value }] }),
      `order ${label}`,
    );
    expectInvalid(
      () => describeInput({ ...descriptorInput, tabs: [{ ...tab, id: value }] }),
      `tab id ${label}`,
    );
  }
  expectInvalid(() => define({ pluginKind: Symbol('workers') }), 'pluginKind symbol');
  assertEquals(calls, 0);
});

Deno.test('kind-specific required fields are checked at runtime', () => {
  const omit = (value: Record<string, unknown>, key: string) => {
    const copy = { ...value };
    delete copy[key];
    return copy;
  };
  const cases: readonly [string, Record<string, unknown>][] = [
    ['route without routePattern', { routes: [omit(route, 'routePattern')] }],
    ['route with a relative routePattern', { routes: [{ ...route, routePattern: 'jobs' }] }],
    ['zone without zone', { zones: [omit(zone, 'zone')] }],
    ['zone with an unknown zone', { zones: [{ ...zone, zone: 'nowhere/v1' }] }],
    ['descriptor without zone', { descriptors: [omit(descriptor, 'zone')] }],
    ['descriptor with an unknown target', { descriptors: [{ ...descriptor, zone: 'nowhere/v1' }] }],
    ['tab without title', { descriptors: [{ ...descriptor, tabs: [omit(tab, 'title')] }] }],
    ['nav without zone', { nav: [omit(nav, 'zone')] }],
    ['nav in a content zone', { nav: [{ ...nav, zone: 'run.detail.panels/v1' }] }],
    ['nav without label', { nav: [omit(nav, 'label')] }],
    ['nav without target', { nav: [omit(nav, 'target')] }],
    ['nav with an unknown target kind', {
      nav: [{ ...nav, target: { kind: 'mailto', href: 'x' } }],
    }],
    ['nav route target without routeId', { nav: [{ ...nav, target: { kind: 'route' } }] }],
    ['nav href target without href', { nav: [{ ...nav, target: { kind: 'href' } }] }],
    ['procedure without procedureId', { procedures: [omit(procedure, 'procedureId')] }],
    ['procedure without owningService', { procedures: [omit(procedure, 'owningService')] }],
  ];
  for (const [label, groups] of cases) {
    expectInvalid(() => define({ pluginKind: 'workers', ...groups }), label);
  }
  const envelope = define({
    pluginKind: 'workers',
    routes: [route],
    zones: [zone],
    descriptors: [{ ...descriptor, tabs: [tab] }, {
      ...descriptor,
      id: 'sections',
      zone: 'inspector/sections/v1',
    }],
    islands: [island],
    nav: [nav, {
      ...nav,
      id: 'docs',
      target: { kind: 'external', href: 'https://example.test/docs' },
    }],
    procedures: [procedure],
  });
  assertEquals(envelope.contributions.length, 8);
});

Deno.test('base is a clean absolute path', () => {
  for (
    const base of [
      '//evil.test',
      '/../etc',
      '/a/../b',
      '/./a',
      '/a\0b',
      '/a b',
      '/a\\b',
      '/a?x',
      '/a#x',
      '/a/',
      '/',
      '/a//b',
    ]
  ) {
    expectInvalid(() => define({ pluginKind: 'workers', base }), `base ${JSON.stringify(base)}`);
  }
  for (const base of ['/workers', '/plugins/workers', '/plugins/workers-v2']) {
    assertEquals(define({ pluginKind: 'workers', base }).base, base);
  }
});
