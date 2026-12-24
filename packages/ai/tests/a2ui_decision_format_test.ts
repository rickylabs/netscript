/** Screens: what a definition accepts, and the block that names one. */

import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  BASIC_CATALOG_DEFINITION,
} from '../src/a2ui/mod.ts';
import {
  type A2uiSlots,
  createDecisionInferenceFormat,
  defineA2uiScreen,
} from '../src/a2ui/decision/mod.ts';
import { A2uiInferenceError, openA2uiInferenceStream } from '../src/a2ui/inference/mod.ts';

const BASIC = [BASIC_CATALOG_DEFINITION];
const SECRET = 'sk-proj-0123456789abcdefghijABCDEFGHIJ';

const order = defineA2uiScreen({
  id: 'order-status',
  description: 'The state of one order.',
  slots: {
    number: { type: 'text', description: 'Order number', required: true, maxLength: 12 },
    status: { type: 'choice', options: ['open', 'shipped'], required: true },
    eta: { type: 'text', description: 'Delivery date' },
    lines: {
      type: 'list',
      fields: { name: { type: 'text' }, count: { type: 'number', min: 1, max: 99 } },
      maxItems: 3,
    },
  },
  components: [
    { id: 'root', component: 'Column', children: ['number', 'status', 'eta', 'lines'] },
    { id: 'number', component: 'Text', text: { '@path': '/number' } },
    { id: 'status', component: 'Text', text: { '@path': '/status' }, variant: 'caption' },
    { id: 'eta', component: 'Text', text: { '@path': '/eta' } },
    { id: 'lines', component: 'List', children: { componentId: 'line', path: '/lines' } },
    { id: 'line', component: 'Text', text: { '@path': 'name' } },
  ],
});

const banner = defineA2uiScreen({
  id: 'banner',
  description: 'A message with an optional button.',
  slots: {
    text: { type: 'text', required: true },
    level: { type: 'choice', options: ['info', 'error'] },
    canRetry: { type: 'boolean' },
  },
  components: ({ level, canRetry }): readonly A2uiComponentNode[] => [
    { id: 'root', component: 'Column', children: canRetry ? ['text', 'retry'] : ['text'] },
    {
      id: 'text',
      component: 'Text',
      text: { '@path': '/text' },
      variant: level === 'error' ? 'body' : 'caption',
    },
    ...(canRetry
      ? [
        {
          id: 'retry',
          component: 'Button',
          child: 'retryLabel',
          action: { event: { name: 'retry' } },
        },
        { id: 'retryLabel', component: 'Text', text: 'Try again' },
      ]
      : []),
  ],
});

const format = createDecisionInferenceFormat({ screens: [order, banner] })(BASIC);
const block = (entry: unknown) => format.compile(JSON.stringify(entry));
const codeOf = (action: () => unknown): string =>
  assertThrows(action, A2uiInferenceError).code.replace('A2UI_DECISION_', '');

Deno.test('a block with a screen becomes a surface whose values are data', () => {
  const lines = [{ name: 'Tea', count: 2 }];
  assertEquals(
    block({
      screen: 'order-status',
      surfaceId: 's1',
      slots: { number: '8492', status: 'open', lines },
    }),
    [{
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: order.layout({ number: '8492', status: 'open' }),
        dataModel: { number: '8492', status: 'open', lines },
      },
    }],
  );
});

Deno.test('a value that looks like a binding or a component stays text', () => {
  const [message] = block({
    screen: 'order-status',
    slots: { number: '{"@path":"/"', status: 'open' },
  });
  assert(message && 'createSurface' in message);
  assertEquals(message.createSurface.surfaceId, 'order-status');
  assertEquals(message.createSurface.dataModel?.number, '{"@path":"/"');
});

Deno.test('an update of a fixed layout changes data only', () => {
  assertEquals(
    block({
      screen: 'order-status',
      surfaceId: 's1',
      slots: { status: 'shipped', eta: null },
      update: true,
    }),
    [
      {
        version: '1.0',
        updateDataModel: { surfaceId: 's1', path: '/status', value: 'shipped' },
      },
      { version: '1.0', updateDataModel: { surfaceId: 's1', path: '/eta', value: null } },
    ],
  );
});

Deno.test('an update of a layout that depends on its values sends the components', () => {
  const slots = { text: 'Failed', canRetry: true };
  const messages = block({ screen: 'banner', slots, update: true });
  assertEquals(messages.length, 3);
  const [first] = messages;
  assert(first && 'updateComponents' in first);
  assertEquals(first.updateComponents.components.map(({ id }) => id), [
    'root',
    'text',
    'retry',
    'retryLabel',
  ]);
  assertEquals(first.updateComponents.components[0]!['@catalogId'], A2UI_BASIC_CATALOG_ID);
  assertEquals(codeOf(() => block({ screen: 'banner', slots: {}, update: true })), 'MISSING_SLOT');
});

Deno.test('a stream shows, changes and removes a screen', () => {
  const stream = openA2uiInferenceStream({ format });
  const response = 'Here: <a2ui>{"screen":"order-status","surfaceId":"a","slots":' +
    '{"number":"</a2ui>","status":"open"}}</a2ui>' +
    '<a2ui>{"screen":"order-status","surfaceId":"a","slots":{"status":"shipped"},"update":true}' +
    '</a2ui>';
  for (const char of response) stream.feed(char);
  assertEquals(stream.store.getSurface('a')?.dataModel, { number: '</a2ui>', status: 'shipped' });
  assertEquals(stream.store.getSurface('a')?.isRootReady, true);
  stream.feed('<a2ui>{"surfaceId":"a","delete":true}</a2ui>');
  stream.close();
  assertEquals(stream.store.listSurfaces(), []);
});

const REJECTED: Readonly<Record<string, readonly [string, unknown]>> = {
  'an unknown screen': ['UNKNOWN_SCREEN', { screen: 'invoice', slots: {} }],
  'a screen named like an inherited key': ['UNKNOWN_SCREEN', { screen: 'constructor' }],
  'a list as the screen': ['UNKNOWN_SCREEN', { screen: ['banner'], surfaceId: 'a' }],
  'an unknown key': ['INVALID_BLOCK', { screen: 'banner', components: [] }],
  'an unknown slot': ['UNKNOWN_SLOT', { screen: 'banner', slots: { text: 'a', html: '<b>' } }],
  'a slot named like an inherited key': [
    'UNKNOWN_SLOT',
    { screen: 'banner', slots: { text: 'a', toString: 'x' } },
  ],
  'a missing slot': ['MISSING_SLOT', { screen: 'order-status', slots: { number: '1' } }],
  'null for a required slot': [
    'INVALID_SLOT',
    { screen: 'order-status', slots: { number: null, status: 'open' } },
  ],
  'a value of another type': [
    'INVALID_SLOT',
    { screen: 'order-status', slots: { number: 8492, status: 'open' } },
  ],
  'a map instead of a text': [
    'INVALID_SLOT',
    { screen: 'order-status', slots: { number: { '@path': '/x' }, status: 'open' } },
  ],
  'a text that is too long': [
    'INVALID_SLOT',
    { screen: 'order-status', slots: { number: '1234567890123', status: 'open' } },
  ],
  'a choice outside its options': [
    'INVALID_SLOT',
    { screen: 'order-status', slots: { number: '1', status: 'lost' } },
  ],
  'a list that is too long': ['INVALID_SLOT', {
    screen: 'order-status',
    slots: { number: '1', status: 'open', lines: Array(4).fill({ name: 'a', count: 1 }) },
  }],
  'an item with an extra field': ['INVALID_SLOT', {
    screen: 'order-status',
    slots: { number: '1', status: 'open', lines: [{ name: 'a', count: 1, onclick: 'x' }] },
  }],
  'an item without a field': ['INVALID_SLOT', {
    screen: 'order-status',
    slots: { number: '1', status: 'open', lines: [{ name: 'a' }] },
  }],
  'an item outside the range': ['INVALID_SLOT', {
    screen: 'order-status',
    slots: { number: '1', status: 'open', lines: [{ name: 'a', count: 100 }] },
  }],
  'an update without a slot': ['INVALID_BLOCK', { screen: 'order-status', update: true }],
  'a deletion with slots': ['INVALID_BLOCK', { surfaceId: 'a', delete: true, slots: {} }],
  'a deletion that is an update': ['INVALID_BLOCK', { surfaceId: 'a', delete: true, update: true }],
  'a deletion without a surface': ['INVALID_BLOCK', { delete: true }],
  'a flag that is no boolean': ['INVALID_BLOCK', { screen: 'banner', update: 'true' }],
  'an empty list': ['INVALID_BLOCK', []],
  'a text': ['INVALID_BLOCK', 'banner'],
};

for (const [name, [code, entry]] of Object.entries(REJECTED)) {
  Deno.test(`a block is rejected for ${name}`, () => {
    assertEquals(codeOf(() => block(entry)), code);
  });
}

Deno.test('a block names a limited number of screens', () => {
  const entries = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      screen: 'banner',
      surfaceId: `s${index}`,
      slots: { text: 'a' },
    }));
  assertEquals(block(entries(100)).length, 100);
  assertEquals(codeOf(() => block(entries(101))), 'TOO_MANY_ENTRIES');
  const messages = [...block(entries(100)), ...block(entries(1))];
  assertEquals(codeOf(() => format.decompile!(messages)), 'UNREPRESENTABLE');
  const start = performance.now();
  assertEquals(codeOf(() => block(entries(5_000))), 'TOO_MANY_ENTRIES');
  assert(performance.now() - start < 500);
});

Deno.test('a secret and broken JSON are rejected without repeating them', () => {
  const secret = assertThrows(
    () => block({ screen: 'banner', slots: { text: SECRET } }),
    A2uiInferenceError,
  );
  assertEquals(secret.code, 'A2UI_SECRET');
  const broken = assertThrows(() => format.compile(`{"screen": ${SECRET}`), A2uiInferenceError);
  assertEquals([broken.code, broken.category], ['A2UI_DECISION_PARSE_ERROR', 'parse']);
  for (const error of [secret, broken]) assertEquals(error.message.includes(SECRET), false);
});

Deno.test('messages of a screen can be written as a block again', () => {
  const first = block({
    screen: 'order-status',
    surfaceId: 'a',
    slots: { number: '1', status: 'open' },
  });
  const messages = [
    ...first,
    ...block({ screen: 'order-status', surfaceId: 'a', slots: { eta: 'Friday' }, update: true }),
    ...block({ screen: 'banner', slots: { text: 'x', canRetry: true } }),
    ...block({ surfaceId: 'a', delete: true }),
  ];
  const source = format.decompile!(messages);
  assertEquals(format.compile(source), messages);
  assertEquals(format.compile(format.decompile!(first)), first);
  // The screen is gone after its deletion, so nothing can change it.
  const late = [
    ...messages,
    ...block({ screen: 'order-status', surfaceId: 'a', slots: { eta: 'x' }, update: true }),
  ];
  assertEquals(codeOf(() => format.decompile!(late)), 'UNREPRESENTABLE');
  const foreign = [{ version: '1.0' as const, createSurface: { surfaceId: 'x' } }];
  assertEquals(codeOf(() => format.decompile!(foreign)), 'UNREPRESENTABLE');
  // An update without a value empties its slot, as `null` does.
  const emptied = block({
    screen: 'order-status',
    surfaceId: 'a',
    slots: { eta: null },
    update: true,
  });
  const update = { surfaceId: 'a', path: '/eta', value: undefined };
  assertEquals(
    format.compile(format.decompile!([...first, { version: '1.0', updateDataModel: update }])),
    [...first, ...emptied],
  );
  // A block that says the same does not exist, so none is written.
  for (
    const change of [
      { path: 'eta', value: 'Friday' },
      { path: '/eta', value: 5 },
      { path: '/number', value: undefined },
      { path: '/eta/day', value: 'Friday' },
      { path: '/number', value: null },
      { value: { number: '2' } },
    ]
  ) {
    const update = { version: '1.0' as const, updateDataModel: { surfaceId: 'a', ...change } };
    assertEquals(
      codeOf(() => format.decompile!([...first, update])),
      'UNREPRESENTABLE',
      JSON.stringify(change),
    );
  }
});

Deno.test('a property that a layout leaves without a value is no property', () => {
  const note = defineA2uiScreen({
    id: 'note',
    description: 'A note that can be quiet.',
    slots: { text: { type: 'text', required: true }, isQuiet: { type: 'boolean' } },
    components: ({ isQuiet }): readonly A2uiComponentNode[] => [{
      id: 'root',
      component: 'Text',
      text: { '@path': '/text' },
      variant: isQuiet ? 'caption' : undefined,
    }],
  });
  const notes = createDecisionInferenceFormat({ screens: [note] })(BASIC);
  const source = JSON.stringify({ screen: 'note', surfaceId: 'n', slots: { text: 'a' } });
  const messages = notes.compile(source);
  assertEquals(notes.decompile!(messages), source);
  assertEquals(notes.decompile!(JSON.parse(JSON.stringify(messages))), source);
});

Deno.test('a value without a JSON form fits no slot', () => {
  const [create] = block({ screen: 'order-status', slots: { number: 'A1', status: 'open' } });
  assert(create && 'createSurface' in create);
  for (const eta of [NaN, 1n, () => 1, new Date(0), [undefined]]) {
    const { createSurface } = create;
    const messages = [{
      ...create,
      createSurface: { ...createSurface, dataModel: { ...createSurface.dataModel, eta } },
    }];
    assertEquals(codeOf(() => format.decompile!(messages)), 'UNREPRESENTABLE');
    assertEquals(codeOf(() => format.promptSnippet([messages])), 'UNREPRESENTABLE');
  }
});

Deno.test('the prompt lists the screens and no catalog', () => {
  const example = block({ screen: 'banner', slots: { text: 'Hi' } });
  const prompt = format.promptSnippet([example]);
  for (
    const line of [
      '- order-status: The state of one order.',
      '  - number: text. Order number',
      '  - status: "open"|"shipped"',
      '  - eta?: text. Delivery date',
      '  - lines?: list of {name: text, count: number from 1 to 99}, at most 3',
      '{"screen":"banner","surfaceId":"banner","slots":{"text":"Hi"}}',
    ]
  ) assertStringIncludes(prompt, line);
  assertEquals(prompt.includes('TextField'), false);
});

Deno.test('a screen is offered only to a renderer with its catalogs', () => {
  const other: A2uiCatalogDefinition = { catalogId: 'https://acme.example/other', components: {} };
  const limited = createDecisionInferenceFormat({ screens: [order] })([other]);
  assertEquals(limited.promptSnippet(), '');
  assertEquals(
    codeOf(() => limited.compile('{"screen":"order-status","slots":{}}')),
    'UNKNOWN_SCREEN',
  );
});

Deno.test('two screens cannot share an ID', () => {
  const create = () => createDecisionInferenceFormat({ screens: [order, order] });
  assertEquals(codeOf(create), 'DUPLICATE_SCREEN');
});

const text = (id: string, path: string): A2uiComponentNode => ({
  id,
  component: 'Text',
  text: { '@path': path },
});
const INVALID_SCREENS: Readonly<
  Record<string, readonly [A2uiSlots, readonly A2uiComponentNode[]]>
> = {
  'no root': [{ a: { type: 'text' } }, [text('b', '/a')]],
  'a missing child': [{}, [{ id: 'root', component: 'Column', children: ['a'] }]],
  'a component that contains itself': [{}, [
    { id: 'root', component: 'Card', child: 'a' },
    { id: 'a', component: 'Card', child: 'root' },
  ]],
  'a path without a slot': [{}, [text('root', '/a')]],
  'a path inside a slot': [{ a: { type: 'text' } }, [text('root', '/a/b')]],
  'a path in an action without a slot': [{}, [
    {
      id: 'root',
      component: 'Button',
      child: 'a',
      action: { event: { name: 'go', context: { id: { '@path': '/id' } } } },
    },
    { id: 'a', component: 'Text', text: 'Go' },
  ]],
  'a relative path outside a list': [{ a: { type: 'text' } }, [text('root', 'a')]],
  'a list of a slot that is no list': [{ a: { type: 'text' } }, [
    { id: 'root', component: 'List', children: { componentId: 'b', path: '/a' } },
    { id: 'b', component: 'Text', text: 'x' },
  ]],
  'a field that the list does not have': [
    { a: { type: 'list', fields: { name: { type: 'text' } } } },
    [
      { id: 'root', component: 'List', children: { componentId: 'b', path: '/a' } },
      text('b', 'price'),
    ],
  ],
  'an unknown component': [{}, [{ id: 'root', component: 'Html' }]],
  'an unknown property': [{}, [{ id: 'root', component: 'Text', text: 'a', html: 'b' }]],
  'two components with one ID': [{}, [
    { id: 'root', component: 'Text', text: 'a' },
    { id: 'root', component: 'Text', text: 'b' },
  ]],
  'a slot with a prototype name': [
    JSON.parse('{"__proto__":{"type":"text"}}'),
    [{ id: 'root', component: 'Text', text: 'a' }],
  ],
  'a choice without options': [
    { a: { type: 'choice', options: [] } },
    [{ id: 'root', component: 'Text', text: 'a' }],
  ],
  'a relative pointer into the facts': [
    { a: { type: 'text', from: 'order/number' } },
    [{ id: 'root', component: 'Text', text: 'a' }],
  ],
  'a list without fields': [
    { a: { type: 'list', fields: {} } },
    [{ id: 'root', component: 'Text', text: 'a' }],
  ],
};

for (const [name, [slots, components]] of Object.entries(INVALID_SCREENS)) {
  Deno.test(`a screen is rejected for ${name}`, () => {
    const error = assertThrows(
      () => defineA2uiScreen({ id: 'x', description: 'x', slots, components }),
      A2uiInferenceError,
    );
    assertEquals(error.code, 'A2UI_SCREEN_INVALID');
  });
}

Deno.test('the ID of a screen is checked', () => {
  const components = [{ id: 'root', component: 'Text', text: 'a' }];
  for (const id of ['', 'none', '../x', 'a b', '-a', 'a'.repeat(129), 'constructor', 'prototype']) {
    assertThrows(
      () => defineA2uiScreen({ id, description: 'x', slots: {}, components }),
      A2uiInferenceError,
    );
  }
});

Deno.test('a layout that breaks for some values fails closed and keeps the values private', () => {
  const broken = defineA2uiScreen({
    id: 'broken',
    description: 'x',
    slots: { name: { type: 'text', required: true } },
    components: ({ name }) => [text('root', `/${name}`)],
  });
  const create = createDecisionInferenceFormat({ screens: [broken] })(BASIC);
  const error = assertThrows(
    () => create.compile('{"screen":"broken","slots":{"name":"private-value"}}'),
    A2uiInferenceError,
  );
  assertEquals(error.code, 'A2UI_SCREEN_INVALID');
  assertEquals(error.message.includes('private-value'), false);
});

Deno.test('a change to one surface does not reach the next one', () => {
  const slots = { number: '1', status: 'open' };
  const [first] = block({ screen: 'order-status', slots });
  assert(first && 'createSurface' in first);
  Reflect.set(first.createSurface.components![0]!, 'children', []);
  const [second] = block({ screen: 'order-status', slots });
  assert(second && 'createSurface' in second);
  assertEquals(second.createSurface.components![0]!.children, [
    'number',
    'status',
    'eta',
    'lines',
  ]);
});

Deno.test('the types of the values follow the slots', () => {
  type Values = Parameters<typeof banner.layout>[0];
  const values: Values = { text: 'a', level: 'info' };
  // @ts-expect-error A required slot is missing.
  const missing: Values = { level: 'info' };
  // @ts-expect-error The option does not exist.
  const unknown: Values = { text: 'a', level: 'fatal' };
  const lines: Parameters<typeof order.layout>[0]['lines'] = [{ name: 'a', count: 1 }];
  assertEquals([values, missing, unknown, lines].length, 4);
});
