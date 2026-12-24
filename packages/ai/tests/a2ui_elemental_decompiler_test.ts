/** The decompiler writes a document that compiles back to the same messages, or it says why not. */

import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
} from '../src/a2ui/mod.ts';
import {
  A2uiElementalError,
  compileElemental,
  createElementalInferenceFormat,
  decompileToElemental,
} from '../src/a2ui/elemental/mod.ts';
import { withAbsentKeys } from './fixtures/a2ui_hostile_input.ts';

const OPS = 'https://acme.example/ops';
const CHILD = { type: 'string', kind: 'child', allowBinding: false };
const OPS_CATALOG: A2uiCatalogDefinition = {
  catalogId: OPS,
  components: {
    Text: { name: 'Text', properties: { value: { type: 'string' }, tone: { type: 'string' } } },
    Frame: {
      name: 'Frame',
      checkable: true,
      properties: {
        header: CHILD,
        children: { kind: 'childList', allowBinding: false },
        aside: { kind: 'childList', allowBinding: false },
        path: { type: 'string' },
        slot: { type: 'string' },
        onSelect: { type: 'object', kind: 'action' },
        close: { type: 'object', kind: 'action' },
        entries: {
          type: 'array',
          itemProperties: { title: { type: 'string' }, action: { kind: 'action' } },
        },
      },
    },
    Free: { name: 'Free' },
  },
  functions: {
    ping: { name: 'ping', returnType: 'void', allowedCallers: 'both' },
    notify: {
      name: 'notify',
      returnType: 'boolean',
      allowedCallers: 'both',
      argOrder: ['value', 'message'],
    },
  },
};
const CATALOGS = [BASIC_CATALOG_DEFINITION, OPS_CATALOG];

const create = (
  components: readonly A2uiComponentNode[],
  rest: Record<string, unknown> = {},
): AgentToRendererMessage => ({
  version: '1.0',
  createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID, components, ...rest },
});
const ops = (...components: readonly A2uiComponentNode[]) => create(components, { catalogId: OPS });
const update = (...components: readonly A2uiComponentNode[]): AgentToRendererMessage => ({
  version: '1.0',
  updateComponents: { surfaceId: 's', components },
});
const data = (path: string, value: unknown): AgentToRendererMessage => ({
  version: '1.0',
  updateDataModel: { surfaceId: 's', path, value },
});
const text = (id: string, value: unknown = id) => ({ id, component: 'Text', text: value });

/** Messages that come back unchanged, with one catalog. */
const ROUND_TRIPS: Readonly<Record<string, readonly AgentToRendererMessage[]>> = {
  'texts with quotes, line breaks, tags and separators': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c', 'd', 'e'] },
    text('a', `say "hi" & 'bye' \\ </a2ui> <a2ui> </script> <!-- -->`),
    text('b', '\n  leading and trailing \n'),
    text('c', '\u2028\u0000\t💡\r\n'),
    text('d', ''),
    text('e', '&amp; &lt; &nbsp; &#39;'),
  ])],
  'texts that look like the notation': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c', 'd', 'e'] },
    text('a', '{$/user/name}'),
    text('b', 'Hi {$/name}'),
    text('c', '  { "key": 1 }  '),
    text('d', '{'),
    text('e', `{'\\ \n \0'}`),
  ])],
  'texts with parts of formatString': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c', 'd', 'e'] },
    ...[
      `\${formatDate(value: /d, format: 'MMM')}`,
      `It's \${formatDate(value: /d, format: "MMM 'at' h")} and '\${/x}'`,
      '${ not closed',
      `a } b \${ ' `,
      '\\${/x} $ {/y}',
    ].map((value, index) => text('abcde'[index]!, { '@call': 'formatString', args: { value } })),
  ])],
  'paths with and without a short form': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c', 'd', 'e', 'f'] },
    ...['/', '', '/a~1b/0', '/with space', 'a.b', 'this'].map((path, index) =>
      text('abcdef'[index]!, { '@path': path })
    ),
  ])],
  'numbers, lists, maps and nested calls': [create([
    { id: 'root', component: 'Column', weight: -1.5e-7, children: ['a', 'b'] },
    text('a', {
      '@call': 'formatString',
      args: { value: [1e21, null, true, { 'a b': "it's", ok: { '@call': '@index' } }] },
    }),
    text('b', { '@call': '@index', args: { offset: 1 } }),
  ])],
  'checks': [create([
    {
      id: 'root',
      component: 'TextField',
      label: 'Name',
      value: { '@path': '/name' },
      '@checks': [
        {
          condition: { '@call': 'required', args: { value: { '@path': '/name' } } },
          message: 'Enter a name',
        },
        {
          condition: { '@call': 'length', args: { value: { '@path': '/name' }, max: 9 } },
          message: 'Length check failed',
        },
        {
          condition: { '@call': 'required', args: { value: { '@path': '/other' } } },
          message: '',
        },
        { condition: { '@path': '/valid' }, message: 'Not valid' },
      ],
      '@accessibility': { label: { '@path': '/label' }, live: 'polite' },
      '@metadata': { extensions: { acme: { a: [1, "it's"] } } },
    },
  ])],
  'actions': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
    ...[
      { event: { name: 'plain' } },
      { event: { name: 'full', context: { id: { '@path': 'id' } }, userMessage: 'Done' } },
      { functionCall: { '@call': 'openUrl', args: { url: { '@path': '/url' } } } },
    ].flatMap((action, index) => {
      const id = 'abc'[index]!;
      return [
        { id, component: 'Button', action, child: `${id}_label` },
        text(`${id}_label`),
      ];
    }),
  ])],
  'components inside items, and a component without a parent': [create([
    {
      id: 'root',
      component: 'Tabs',
      tabs: [{ title: 'A', child: 'a' }, { title: 'B', child: 'b' }],
    },
    text('a'),
    text('b'),
    text('loose'),
  ])],
  'a template, nested templates and the item itself': [create([
    { id: 'root', component: 'List', children: { componentId: 'row', path: '/rows' } },
    { id: 'row', component: 'List', children: { componentId: 'cell', path: 'cells' } },
    text('cell', { '@path': '' }),
  ])],
  'a template with a path without a short form': [create([
    { id: 'root', component: 'List', children: { componentId: 'row', path: '/a b' } },
    text('row'),
  ])],
  'an empty list of children': [create([{ id: 'root', component: 'Row', children: [] }])],
  'a component that two others name': [create([
    { id: 'root', component: 'Column', children: ['a', 'b'] },
    { id: 'a', component: 'Card', child: 'shared' },
    text('shared'),
    { id: 'b', component: 'Card', child: 'shared' },
  ])],
  'a child that the messages do not hold': [update({ id: 'a', component: 'Card', child: 'other' })],
  'a data model, and writes after it': [
    create([text('root')], { dataModel: { a: { 'b c': [1, null, '</script><!--'] } } }),
    data('/a/d', { '@path': 'data' }),
    data('/', { a: 1 }),
    data('/', null),
  ],
  'a surface without components': [
    { version: '1.0', createSurface: { surfaceId: 's', catalogId: A2UI_BASIC_CATALOG_ID } },
    data('/a', 1),
  ],
  'data before components': [data('/a', 1), update(text('a')), data('/', { a: 2 })],
  'two updates': [update(text('a')), update(text('a', 'again'))],
  'surfaces with quotes in their IDs, removals and calls': [
    { version: '1.0', deleteSurface: { surfaceId: `a "b" <c> & 'd'` } },
    {
      version: '1.0',
      callRendererFunction: {
        functionCallId: 'call_1',
        callFunction: {
          '@call': 'formatNumber',
          args: { value: { '@path': '/n' }, decimals: 2 },
          catalogId: A2UI_BASIC_CATALOG_ID,
        },
      },
    },
  ],
};

/** Names that would be an expression or a reference if a document did not write them as they are. */
const NAMES: readonly string[] = [
  '{s1}',
  'a{$b}',
  ' {s} ',
  "{'s'}",
  '&amp;',
  '&nbsp;',
  '&',
  '</a2ui>',
  '<!--',
  'a\nb',
  ' ',
  '💡 "\' `',
];

for (const name of NAMES) {
  Deno.test(`round trip: the name ${JSON.stringify(name)} at every place`, () => {
    const catalog: A2uiCatalogDefinition = {
      catalogId: name,
      components: {
        Text: { name: 'Text', properties: { [name]: { type: 'string' } } },
        Row: { name: 'Row', properties: { [name]: { kind: 'childList', allowBinding: false } } },
      },
      functions: { ping: { name: 'ping', returnType: 'void', allowedCallers: 'both' } },
    };
    const catalogs = [BASIC_CATALOG_DEFINITION, catalog];
    const pointer = `/${name.replaceAll('/', '~1')}`;
    const messages: readonly AgentToRendererMessage[] = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: name,
          catalogId: name,
          components: [
            { id: 'root', component: 'Row', [name]: ['a', 'b'] },
            { id: 'a', component: 'Text', [name]: 'a' },
            { id: 'b', component: 'Card', '@catalogId': A2UI_BASIC_CATALOG_ID, child: 'c' },
            { id: 'c', component: 'Text', [name]: 'a' },
          ],
        },
      },
      { version: '1.0', updateDataModel: { surfaceId: name, path: pointer, value: name } },
      {
        version: '1.0',
        callRendererFunction: {
          functionCallId: name,
          callFunction: { '@call': 'ping', args: { [name]: name }, catalogId: name },
        },
      },
      { version: '1.0', deleteSurface: { surfaceId: name } },
    ];
    const source = decompileToElemental(messages, catalogs);
    assertEquals(compileElemental(source, catalogs), messages, source);
  });
}

for (const [name, messages] of Object.entries(ROUND_TRIPS)) {
  Deno.test(`round trip: ${name}`, () => {
    const source = decompileToElemental(messages);
    assertEquals(compileElemental(source), messages, source);
    assertEquals(decompileToElemental(compileElemental(source)), source);
    assertEquals(decompileToElemental(withAbsentKeys(messages)), source);
  });
}

/** Messages that come back unchanged, with two catalogs. */
const TWO_CATALOGS: Readonly<Record<string, readonly AgentToRendererMessage[]>> = {
  'names that both catalogs declare': [create([
    { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
    text('a'),
    { id: 'b', component: 'Text', '@catalogId': OPS, value: 'b' },
    { id: 'c', component: 'Free', '@catalogId': OPS, anyName: 1, other: { '@call': '@index' } },
  ])],
  'slots, lists and names that Elemental uses itself': [ops(
    {
      id: 'root',
      component: 'Frame',
      header: 'h',
      children: ['a', 'b'],
      aside: { componentId: 'row', path: '/rows' },
      path: 'a path',
      slot: 'a slot',
      onSelect: { event: { name: 'select' } },
      close: { functionCall: { '@call': 'ping', args: { 'any thing': 1 } } },
      entries: [{ title: 'A', action: { event: { name: 'a' } } }],
      '@checks': [{
        condition: { '@call': 'notify', args: { value: 1, message: 'm' } },
        message: 'Notify check failed',
      }],
    },
    { id: 'h', component: 'Text', value: 'h' },
    { id: 'a', component: 'Text', value: 'a' },
    { id: 'b', component: 'Text', value: 'b' },
    { id: 'row', component: 'Text', value: 'row' },
  )],
  'a component that declares nothing': [ops({
    id: 'root',
    component: 'Free',
    checks: 'mine',
    path: 'p',
    HTMLName: 'x',
    'with-dash': 'y',
    posterUrl: 'z',
  })],
  'an update of a surface with another catalog': [
    ops({ id: 'root', component: 'Text', value: 'a' }),
    update({ id: 'root', component: 'Text', '@catalogId': OPS, value: 'b' }),
  ],
  'a call with arguments that need a script': [{
    version: '1.0',
    callRendererFunction: {
      functionCallId: 'mine',
      callFunction: {
        '@call': 'ping',
        args: { name: 'n', 'a b': { '@path': '/x' } },
        catalogId: OPS,
      },
    },
  }],
};

/** Orders the keys of components, because a script stands after the attributes. */
const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map((
      [key, entry],
    ) => [key, sorted(entry)]),
  );
};

for (const [name, messages] of Object.entries(TWO_CATALOGS)) {
  Deno.test(`round trip with two catalogs: ${name}`, () => {
    const source = decompileToElemental(messages, CATALOGS);
    assertEquals(sorted(compileElemental(source, CATALOGS)), sorted(messages), source);
    assertEquals(decompileToElemental(withAbsentKeys(messages), CATALOGS), source);
  });
}

Deno.test('the short forms', () => {
  const source = decompileToElemental([create([
    { id: 'root', component: 'Column', children: ['pick', 'go'] },
    {
      id: 'pick',
      component: 'ChoicePicker',
      options: [{ label: 'A', value: 'A' }, { label: 'B', value: 'b' }],
      value: { '@path': '/pick' },
      '@checks': [{
        condition: { '@call': 'required', args: { value: { '@path': '/pick' } } },
        message: 'Required check failed',
      }],
    },
    { id: 'go', component: 'Button', action: { event: { name: 'go' } }, child: 'label' },
    text('label', 'Go'),
  ])]);
  assertEquals(
    source,
    `<body id="s">
  <ui-column id="root">
    <ui-choice-picker id="pick" options="{['A', {label: 'B', value: 'b'}]}" value="{$/pick}" checks="{[required()]}" />
    <ui-button id="go" onclick="{Event('go')}">
      <ui-text id="label" text="Go" />
    </ui-button>
  </ui-column>
</body>`,
  );
});

Deno.test('very deep components stay within the limit of the parser', () => {
  const levels = 200;
  const nodes: A2uiComponentNode[] = Array.from({ length: levels }, (_, level) => ({
    id: level === 0 ? 'root' : `n${level}`,
    component: 'List',
    children: { componentId: `n${level + 1}`, path: 'next' },
  }));
  const messages = [create([...nodes, text(`n${levels}`)])];
  const compiled = compileElemental(decompileToElemental(messages));
  assertEquals(
    'createSurface' in compiled[0]! && new Set(compiled[0].createSurface.components),
    new Set('createSurface' in messages[0]! ? messages[0].createSurface.components : []),
  );
});

Deno.test('a name with a character that no document can hold is an error', () => {
  assertThrows(
    () => decompileToElemental([{ version: '1.0', deleteSurface: { surfaceId: 'a\0' } }]),
    A2uiElementalError,
  );
});

Deno.test('messages past a limit of the compiler are errors', () => {
  const nest = (levels: number): unknown => {
    let value: unknown = 1;
    for (let level = 0; level < levels; level++) value = { a: value };
    return value;
  };
  const texts = (count: number) => Array.from({ length: count }, (_, index) => text(`t${index}`));
  const root = (count: number) => ({
    id: 'root',
    component: 'Column',
    children: texts(count).map(({ id }) => id),
  });
  for (
    const [fits, isTooLarge] of [
      [[data('/a', nest(60))], [data('/a', nest(80))]],
      [[update(text('a', 'a'))], [data('/a', nest(20_000))]],
      [[create([root(1_000), ...texts(1_000)])], [create([root(2_500), ...texts(2_500)])]],
    ]
  ) {
    assertEquals(compileElemental(decompileToElemental(fits!)), fits);
    const error = assertThrows(() => decompileToElemental(isTooLarge!), A2uiElementalError);
    assertEquals(error.code, 'A2UI_ELEMENTAL_UNREPRESENTABLE');
  }
});

Deno.test('messages without a notation are errors', () => {
  const cases: Readonly<Record<string, readonly AgentToRendererMessage[]>> = {
    UNREPRESENTABLE: [
      create([text('root')], { sendDataModel: true }),
      create([text('root')], { metadata: { extensions: { acme: 1 } } }),
      create([text('a')]),
      update({ id: 'a', component: 'Free' }, { id: 'a', component: 'Free' }),
      { version: '1.0', agentFunctionResponse: { functionCallId: 'a', value: 1 } },
      {
        version: '1.0',
        callRendererFunction: {
          surfaceId: 's',
          functionCallId: 'a',
          callFunction: { '@call': 'ping', catalogId: OPS },
        },
      },
      create([{ id: 'root', component: 'Button', child: 'a', action: { other: 1 } }, text('a')]),
    ],
    UNKNOWN_NAME: [
      create([{ id: 'root', component: 'Mystery' }]),
      create([text('root', { '@call': 'mystery' })]),
      create([{ id: 'root', component: 'toString' }]),
    ],
    UNKNOWN_CATALOG: [create([text('root')], { catalogId: 'https://acme.example/none' })],
    AMBIGUOUS_CATALOG: [update({ id: 'a', component: 'Text' })],
  };
  for (const [code, list] of Object.entries(cases)) {
    for (const message of list) {
      const error = assertThrows(
        () => decompileToElemental([message], CATALOGS),
        A2uiElementalError,
      );
      assertEquals(error.code, `A2UI_ELEMENTAL_${code}`, JSON.stringify(message));
    }
  }
  const undeclared = assertThrows(
    () => decompileToElemental([create([{ ...text('root'), color: 'red' }])]),
    A2uiElementalError,
  );
  assertEquals(undeclared.code, 'A2UI_UNKNOWN_PROPERTY');
});

Deno.test('the prompt lists every element, with the examples in Elemental', () => {
  const format = createElementalInferenceFormat(CATALOGS);
  const prompt = format.promptSnippet([[create([text('root', 'Hello')])]]);
  for (
    const part of [
      '// <ui-choice-picker>\ninterface ChoicePicker { options: (string | { label: Dynamic<string>; value: string })[];',
      "'display-style'?: 'checkbox' | 'chips'",
      'interface Button { child: Element; onclick: Action;',
      "'on-select'?: Action; 'on-close'?: Action",
      'function formatNumber(value, decimals?: number, grouping?: boolean): string;',
      'function openUrl(url): void; // In an action only.',
      'Several catalogs declare `Text`.',
      '<a2ui>\n<body id="s">\n  <ui-text id="root" text="Hello" />\n</body>\n</a2ui>',
    ]
  ) assertStringIncludes(prompt, part);
  assertEquals(prompt, format.promptSnippet([[create([text('root', 'Hello')])]]));
  // A name belongs to the default catalog first, so the prompt lists that one first.
  const ops = createElementalInferenceFormat(CATALOGS, { defaultCatalogId: OPS }).promptSnippet();
  assertEquals(ops.indexOf(`(${OPS})`) < ops.indexOf(`(${A2UI_BASIC_CATALOG_ID})`), true);
  assertEquals(
    createElementalInferenceFormat().promptSnippet().includes(
      'A name belongs to the first catalog',
    ),
    false,
  );
});
