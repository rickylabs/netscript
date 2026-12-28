/** What an Elemental document compiles to, and what the strict parser rejects. */

import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
} from '../src/a2ui/mod.ts';
import { A2uiElementalError, compileElemental } from '../src/a2ui/elemental/mod.ts';
import { isA2uiInferenceError } from '../src/a2ui/inference/mod.ts';

const OPS = 'https://acme.example/ops';
const literal = (type: string) => ({ type, allowBinding: false });
const OPS_CATALOG: A2uiCatalogDefinition = {
  catalogId: OPS,
  components: {
    Text: { name: 'Text', properties: { value: { type: 'string' } } },
    SplitView: {
      name: 'SplitView',
      properties: {
        leading: { type: 'string', kind: 'child', allowBinding: false },
        trailingItems: { kind: 'childList', allowBinding: false },
        onChanged: { type: 'object', kind: 'action', allowBinding: false },
        submitAction: { type: 'object', kind: 'action', allowBinding: false },
        path: literal('string'),
        columns: { type: 'array', allowBinding: false, itemProperties: { key: literal('string') } },
      },
    },
    Free: { name: 'Free' },
  },
  functions: {
    ping: {
      name: 'ping',
      returnType: 'void',
      allowedCallers: 'both',
      argOrder: ['host', 'maxTries'],
      argTypes: { maxTries: 'number' },
    },
    notify: {
      name: 'notify',
      returnType: 'boolean',
      allowedCallers: 'both',
      argOrder: ['value', 'message'],
    },
  },
};
const BOTH = [BASIC_CATALOG_DEFINITION, OPS_CATALOG];

/** Compiles the inside of a body and returns the components by ID. */
function components(
  body: string,
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const [message] = compileElemental(`<body id="s">${body}</body>`, catalogs);
  assert(message && 'createSurface' in message);
  return Object.fromEntries(
    (message.createSurface.components ?? []).map((node) => [node.id, node]),
  );
}

/** Compiles one expression as the text of a component. */
function value(expression: string): unknown {
  return components(`<ui-text id="root" text="${expression}" />`).root!.text;
}

Deno.test('elements nest, and the flat list names each component before its children', () => {
  const [message] = compileElemental(`
    <body id="s">
      <ui-column id="root" justify="spaceBetween">
        <ui-card><ui-text text="One" /></ui-card>
        <ui-text id="two" text='Say "hi"' />
      </ui-column>
    </body>`);
  assertEquals(message, {
    version: '1.0',
    createSurface: {
      surfaceId: 's',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', justify: 'spaceBetween', children: ['comp_0', 'two'] },
        { id: 'comp_0', component: 'Card', child: 'comp_1' },
        { id: 'comp_1', component: 'Text', text: 'One' },
        { id: 'two', component: 'Text', text: 'Say "hi"' },
      ],
    },
  });
});

Deno.test('a generated ID skips the IDs that the document gives', () => {
  const nodes = components(
    '<ui-row id="root"><ui-text text="a" /><ui-text id="comp_0" text="b" /></ui-row>',
  );
  assertEquals(nodes.root!.children, ['comp_1', 'comp_0']);
});

Deno.test('expressions', () => {
  const cases: Readonly<Record<string, unknown>> = {
    '{$/user/name}': { '@path': '/user/name' },
    '{ $name }': { '@path': 'name' },
    '{$/a-b/~1c/0}': { '@path': '/a-b/~1c/0' },
    '{$/}': { '@path': '/' },
    '{$this}': { '@path': '' },
    '{$.}': { '@path': '' },
    "{'it\\'s \\u0041\\n'}": "it's A\n",
    "{'^\\d+$'}": '^\\d+$',
    "{'a ${/x} b'}": 'a ${/x} b',
    '{@index}': { '@call': '@index' },
    '{@index(offset: 1)}': { '@call': '@index', args: { offset: 1 } },
    '{formatNumber(1.5e2, 2)}': { '@call': 'formatNumber', args: { value: 150, decimals: 2 } },
    '{formatNumber(value: -1, grouping: false,)}': {
      '@call': 'formatNumber',
      args: { value: -1, grouping: false },
    },
    "{formatString(value: 'Hi ${formatDate(value: /d, format: 'MMM')}')}": {
      '@call': 'formatString',
      args: { value: "Hi ${formatDate(value: /d, format: 'MMM')}" },
    },
    "{{'@path': '/a b'}}": { '@path': '/a b' },
    'a &lt; b &amp;amp; &#x1F4A1;&#33;': 'a < b &amp; 💡!',
    'https://acme.example/?a=1&b=2': 'https://acme.example/?a=1&b=2',
    ' kept ': ' kept ',
    "{pluralize(value: $n, one: '1', other: formatString(value: '${n}'))}": {
      '@call': 'pluralize',
      args: {
        value: { '@path': 'n' },
        one: '1',
        other: { '@call': 'formatString', args: { value: '${n}' } },
      },
    },
  };
  for (const [source, expected] of Object.entries(cases)) {
    assertEquals(value(source), expected, source);
  }
});

Deno.test('properties, options, checks and actions', () => {
  const nodes = components(`
    <ui-column id="root">
      <ui-choice-picker id="picker" value="{$/size}" display-style="chips" filterable
        options="{['S', {label: 'Medium', value: 'M'}]}"
        checks="{[required()]}" accessibility="{{label: 'Size', live: 'polite'}}" />
      <ui-text-field id="zip" label="Zip" value="{$/zip}"
        checks="{[required(message: 'Enter one.'), regex('^\\d{5}$'), length($/other, 1),
          {condition: $/valid, message: 'Wrong'}]}" />
      <ui-button id="save" onclick="{Event('save', {zip: $/zip}, 'Saved')}"><ui-text text="Save" /></ui-button>
      <ui-button id="open" on-action="{openUrl(url: $/url)}"><ui-text text="Open" /></ui-button>
    </ui-column>`);
  const zip = { '@path': '/zip' };
  assertEquals(nodes.picker, {
    id: 'picker',
    component: 'ChoicePicker',
    value: { '@path': '/size' },
    displayStyle: 'chips',
    filterable: true,
    options: [{ label: 'S', value: 'S' }, { label: 'Medium', value: 'M' }],
    '@accessibility': { label: 'Size', live: 'polite' },
    '@checks': [{
      condition: { '@call': 'required', args: { value: { '@path': '/size' } } },
      message: 'Required check failed',
    }],
  });
  assertEquals(nodes.zip!['@checks'], [
    { condition: { '@call': 'required', args: { value: zip } }, message: 'Enter one.' },
    {
      condition: { '@call': 'regex', args: { value: zip, pattern: '^\\d{5}$' } },
      message: 'Regex check failed',
    },
    {
      condition: { '@call': 'length', args: { value: { '@path': '/other' }, min: 1 } },
      message: 'Length check failed',
    },
    { condition: { '@path': '/valid' }, message: 'Wrong' },
  ]);
  assertEquals(nodes.save!.action, {
    event: { name: 'save', context: { zip }, userMessage: 'Saved' },
  });
  assertEquals(nodes.open!.action, {
    functionCall: { '@call': 'openUrl', args: { url: { '@path': '/url' } } },
  });
});

Deno.test('templates, slots, scripts and references', () => {
  const nodes = components(
    `<link rel="catalog" href="${OPS}">
     <ui-split-view id="root" path="literal" on-changed="{Event('a')}" on-submit-action="{ping('h')}">
       <ui-free slot="leading" some-name="{4}" child-id="other" />
       <template slot="trailingItems" path="{$/rows}"><ui-text value="{$name}" /></template>
       <script type="application/json" slot="columns">[{"key": "name"}]</script>
     </ui-split-view>
     <ui-free id="other" checked="yes" />`,
    BOTH,
  );
  assertEquals(nodes, {
    root: {
      id: 'root',
      component: 'SplitView',
      path: 'literal',
      onChanged: { event: { name: 'a' } },
      submitAction: { functionCall: { '@call': 'ping', args: { host: 'h' } } },
      leading: 'comp_0',
      trailingItems: { componentId: 'comp_1', path: '/rows' },
      columns: [{ key: 'name' }],
    },
    comp_0: { id: 'comp_0', component: 'Free', someName: 4, childId: 'other' },
    comp_1: { id: 'comp_1', component: 'Text', value: { '@path': 'name' } },
    other: { id: 'other', component: 'Free', checked: 'yes' },
  });
});

Deno.test('a check takes the value of its component from an attribute or from a script', () => {
  const script = '<script type="application/json" slot="value">{ "@path": "/name" }</script>';
  const field = 'ui-text-field id="root" label="a"';
  const check = `checks="{[required()]}"`;
  const expected = components(`<${field} value="{$/name}" ${check} />`);
  assertEquals(components(`<${field} ${check}>${script}</ui-text-field>`), expected);
  assertEquals(expected.root!['@checks'], [
    {
      condition: { '@call': 'required', args: { value: { '@path': '/name' } } },
      message: 'Required check failed',
    },
  ]);
});

Deno.test('several catalogs', async (t) => {
  await t.step('a surface has a default catalog, and other elements name theirs', () => {
    const nodes = components(
      `<ui-column id="root">
         <ui-text id="basic" text="{formatNumber(1)}" />
         <ui-text id="ops" catalog-id="${OPS}" value="{ping(host: 'h', catalogId: '${OPS}')}" />
         <ui-free id="free" />
       </ui-column>`,
      BOTH,
    );
    assertEquals(nodes.basic, {
      id: 'basic',
      component: 'Text',
      text: { '@call': 'formatNumber', args: { value: 1 } },
    });
    assertEquals(nodes.ops!['@catalogId'], OPS);
    assertEquals(nodes.ops!.value, { '@call': 'ping', args: { host: 'h' }, catalogId: OPS });
    assertEquals(nodes.free!['@catalogId'], OPS);
  });
  await t.step('an update names every catalog, because it has no place for a default', () => {
    const [message] = compileElemental(
      '<body id="s" update><ui-text id="a" text="{formatNumber(1)}" /></body>',
      BOTH,
    );
    assertEquals(message, {
      version: '1.0',
      updateComponents: {
        surfaceId: 's',
        components: [{
          id: 'a',
          component: 'Text',
          '@catalogId': A2UI_BASIC_CATALOG_ID,
          text: { '@call': 'formatNumber', args: { value: 1 }, catalogId: A2UI_BASIC_CATALOG_ID },
        }],
      },
    });
  });
});

Deno.test('a body with data only', () => {
  const data = '<script type="application/json">{"a": 1}</script>';
  const model = { version: '1.0', updateDataModel: { surfaceId: 's', path: '/', value: { a: 1 } } };
  assertEquals<unknown>(compileElemental(`<body id="s">${data}</body>`), [model]);
  assertEquals<unknown>(compileElemental(`<body id="s" update>${data}</body>`), [model]);
  assertEquals<unknown>(
    compileElemental(
      `<body><link rel="catalog" href="${A2UI_BASIC_CATALOG_ID}" />${data}</body>`,
      undefined,
      { defaultSurfaceId: 'main' },
    ),
    [{
      version: '1.0',
      createSurface: {
        surfaceId: 'main',
        catalogId: A2UI_BASIC_CATALOG_ID,
        dataModel: { a: 1 },
      },
    }],
  );
});

Deno.test('messages follow the order of the document', () => {
  const messages = compileElemental(
    `<ui-delete-surface id="d" surface-id="old" />
     <body id="s">
       <script type="application/json" path="/n">null</script>
       <ui-text id="root" text="Hi" />
       <script type="application/json">{"n": 1}</script>
     </body>
     <ui-call-function name="ping" host="{$/h}" max-tries="{3}" />
     <ui-call-function id="mine" name="ping" catalog-id="${OPS}">
       <script type="application/json" slot="args">{"host": "a"}</script>
       <script type="application/json" slot="maxTries">2</script>
     </ui-call-function>`,
    BOTH,
  );
  const call = (functionCallId: string, args: unknown) => ({
    version: '1.0',
    callRendererFunction: {
      functionCallId,
      callFunction: { '@call': 'ping', args, catalogId: OPS },
    },
  });
  assertEquals<unknown>(messages, [
    { version: '1.0', deleteSurface: { surfaceId: 'old' } },
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'Hi' }],
        dataModel: { n: 1 },
      },
    },
    { version: '1.0', updateDataModel: { surfaceId: 's', path: '/n', value: null } },
    call('call_1', { host: { '@path': '/h' }, maxTries: 3 }),
    call('mine', { host: 'a', maxTries: 2 }),
  ]);
});

/** Documents that a tolerant parser would accept, by the code of their error. */
const REJECTED: Readonly<Record<string, readonly string[]>> = {
  UNCLOSED: [
    '<body id="s"><ui-text id="root" text="a" />',
    '<body id="s"><ui-card id="root">',
    '<body id="s"><ui-text id="root" text="a',
    '<body id="s"><ui-text id="root"',
    '<body id="s"><ui-text id="root" text=',
    '<body id="s"><!-- a </body>',
    '<body id="s"><script type="application/json">{"a": 1}</body>',
    '<body id="s"></body',
    '<',
  ],
  CROSSED: [
    '<body id="s"><ui-card id="root"><ui-text text="a" /></body></ui-card>',
    '<body id="s"></body></body>',
    '<link rel="catalog" href="x"></link>',
  ],
  TEXT: [
    'Hello',
    '<body id="s">Hello</body>',
    '<body id="s"><ui-button id="root" onclick="{Event(\'a\')}">Go</ui-button></body>',
    '<body id="s">{items.map((item) => item)}</body>',
    '<body id="s">&nbsp;</body>',
    // A script ends at the first closing tag, as in HTML.
    '<body id="s"><script type="application/json">{"a": "</script>"}</body>',
  ],
  TAG: [
    '<!doctype html><body id="s"></body>',
    '<body id="s"><![CDATA[a]]></body>',
    '<?xml version="1.0"?><body id="s"></body>',
    '<></>',
    '< body id="s"></body>',
    '<body id="s"><ui-text id="root" text="a" {...props} /></body>',
    '<body id="s"><ui-text id="root" text="a" / ></body>',
    '<body id="s"><ui-text id="root" text="a" "b" /></body>',
  ],
  ATTRIBUTE: [
    '<body id=s></body>',
    '<body id="s"><ui-text id="root" text={"a"} /></body>',
    '<body id="s"><ui-slider id="root" value={4} max="{5}" /></body>',
    '<body id="s"><ui-text id="root"text="a" /></body>',
    '<body id="s"><ui-text id="root" text /></body>',
    '<body id=""></body>',
    '<body id="s" update="true"></body>',
    '<ui-call-function name="formatNumber" value />',
  ],
  DUPLICATE_ATTRIBUTE: ['<body id="s" id="t"></body>'],
  REFERENCE: ['&nbsp;', '&#0;', '&#xD800;', '&#x110000;', '&#99999999;', '&copy;'].map((text) =>
    `<body id="s"><ui-text id="root" text="${text}" /></body>`
  ),
  CHARACTER: ['<body id="s"><ui-text id="root" text="\0" /></body>'],
  UNKNOWN_ELEMENT: [
    '<div></div>',
    '<body id="s"><iframe src="https://acme.example"></iframe></body>',
    '<body id="s"><style>a { }</style></body>',
    '<BODY id="s"></BODY>',
    '<body id="s"><Card /></body>',
    '<body id="s"><img src="x" onerror="steal()" /></body>',
  ],
  MISPLACED_ELEMENT: [
    '<ui-text id="root" text="a" />',
    '<script type="application/json">{}</script>',
    '<body id="s"><body id="t"></body></body>',
    '<body id="s"><ui-delete-surface surface-id="a" /></body>',
    '<body id="s"><ui-call-function name="formatNumber" value="{1}" /></body>',
    '<body id="s"><template><ui-text text="a" /></template></body>',
    '<body id="s"><ui-card id="root"><link rel="catalog" href="a" /></ui-card></body>',
    '<ui-call-function name="formatNumber"><ui-text text="a" /></ui-call-function>',
  ],
  UNKNOWN_COMPONENT: [
    '<body id="s"><ui-raw-html id="root" /></body>',
    '<body id="s"><ui-to-string id="root" /></body>',
    '<body id="s"><ui-constructor id="root" /></body>',
    '<body id="s"><ui-Text id="root" text="a" /></body>',
  ],
  UNKNOWN_ATTRIBUTE: [
    '<body id="s" class="a"></body>',
    '<body id="s" onload="steal()"></body>',
    '<body id="s"><ui-text id="root" text="a" onclick="{Event(\'a\')}" /></body>',
    '<body id="s"><ui-text id="root" text="a" style="color: red" /></body>',
    '<body id="s"><ui-choice-picker id="root" options="{[]}" value="{[]}" displayStyle="chips" /></body>',
    '<body id="s"><ui-text-field id="root" label="a" value="b" required pattern="a" /></body>',
    '<body id="s"><ui-text id="root" text="a" path="{$/a}" /></body>',
    '<body id="s"><ui-button id="root" action="{Event(\'a\')}"><ui-text text="a" /></ui-button></body>',
    '<body id="s"><ui-text id="root" text="a" has-own-property="a" /></body>',
  ],
  DUPLICATE_PROPERTY: [
    '<body id="s"><ui-button id="root" onclick="{Event(\'a\')}" on-action="{Event(\'a\')}"><ui-text text="a" /></ui-button></body>',
    '<body id="s"><ui-row id="root" children="{[\'a\']}"><ui-text text="a" /></ui-row></body>',
    '<body id="s"><ui-list id="root" path="{$/a}"><ui-text text="a" /><template><ui-text text="a" /></template></ui-list></body>',
    '<body id="s"><ui-text id="root" text="a"><script type="application/json" slot="text">"b"</script></ui-text></body>',
  ],
  SLOT: [
    '<body id="s"><ui-text id="root" text="a" slot="child" /></body>',
    '<body id="s"><ui-card id="root"><ui-text text="a" /><ui-text text="b" /></ui-card></body>',
    '<body id="s"><ui-card id="root"><ui-text text="a" slot="text" /></ui-card></body>',
    '<body id="s"><ui-modal id="root"><ui-text text="a" /></ui-modal></body>',
    '<body id="s"><ui-text id="root" text="a"><ui-text text="b" /></ui-text></body>',
    '<body id="s"><ui-card id="root"><ui-text text="a" slot="constructor" /></ui-card></body>',
    '<body id="s"><ui-text id="root"><script type="application/json">"a"</script></ui-text></body>',
    '<body id="s"><ui-text id="root" text="a"><script type="application/json" slot="id">"b"</script></ui-text></body>',
    '<body id="s"><ui-text id="root" text="a"><script type="application/json" slot="@metadata">{}</script></ui-text></body>',
    '<ui-call-function name="formatNumber"><script type="application/json">1</script></ui-call-function>',
    '<ui-call-function name="formatNumber"><script type="application/json" slot="args">[1]</script></ui-call-function>',
  ],
  TEMPLATE: [
    '<body id="s"><ui-list id="root"><template><ui-text text="a" /></template></ui-list></body>',
    '<body id="s"><ui-list id="root" path="/a"><template><ui-text text="a" /></template></ui-list></body>',
    '<body id="s"><ui-list id="root" path="{$/a}"><template></template></ui-list></body>',
    '<body id="s"><ui-list id="root" path="{$/a}"><template><ui-text text="a" /><ui-text text="b" /></template></ui-list></body>',
    '<body id="s"><ui-card id="root" path="{$/a}"><template><ui-text text="a" /></template></ui-card></body>',
  ],
  SCRIPT: [
    '<body id="s"><script>steal()</script></body>',
    '<body id="s"><script type="text/javascript">steal()</script></body>',
    '<body id="s"><script type="module">steal()</script></body>',
    '<body id="s"><script type="application/json" src="https://acme.example/a.js">{}</script></body>',
    '<body id="s"><script type="application/json" slot="a">{}</script></body>',
    '<body id="s"><script type="application/json" path="a">{}</script></body>',
    '<body id="s"><script type="application/json" path="">{}</script></body>',
    '<body id="s"><script type="application/json" /></body>',
    '<body id="s"><script type="application/json">[1]</script></body>',
    '<body id="s"><script type="application/json">{}</script><script type="application/json">{}</script></body>',
    '<body id="s"><ui-text id="root" text="a"><script type="application/json" slot="text" path="/a">"b"</script></ui-text></body>',
  ],
  JSON: [
    '<body id="s"><script type="application/json">{a: 1}</script></body>',
    '<body id="s"><script type="application/json">alert(1)</script></body>',
    '<body id="s"><script type="application/json"></script></body>',
  ],
  LINK: [
    '<body id="s"><link rel="stylesheet" href="a" /></body>',
    '<body id="s"><link rel="catalog" /></body>',
    '<body id="s"><script type="application/json">{}</script><link rel="catalog" href="a" /></body>',
    `<body id="s" update><link rel="catalog" href="${A2UI_BASIC_CATALOG_ID}" /></body>`,
  ],
  UNKNOWN_CATALOG: [
    '<body id="s"><link rel="catalog" href="https://acme.example/none" /></body>',
    '<body id="s"><ui-text id="root" catalog-id="https://acme.example/none" text="a" /></body>',
    '<body id="s"><ui-text id="root" text="{formatNumber(value: 1, catalogId: \'none\')}" /></body>',
    '<ui-call-function name="formatNumber" catalog-id="none" value="{1}" />',
  ],
  EMPTY: ['', ' <!-- nothing --> ', '<body id="s"></body>', '<body id="s" update></body>'],
  NO_ROOT: ['<body id="s"><ui-text id="a" text="a" /></body>'],
  MISSING_ID: ['<body id="s" update><ui-card id="a"><ui-text text="a" /></ui-card></body>'],
  INVALID_ID: [
    '<body id="s"><ui-text id="a b" text="a" /></body>',
    '<body id="s"><ui-text id="1" text="a" /></body>',
  ],
  DUPLICATE_ID: [
    '<body id="s"><ui-row id="root"><ui-text id="a" text="a" /><ui-text id="a" text="b" /></ui-row></body>',
  ],
  DELETE: [
    '<ui-delete-surface />',
    '<ui-delete-surface surface-id="a"><ui-text text="a" /></ui-delete-surface>',
  ],
  CALL: ['<ui-call-function />'],
  UNKNOWN_FUNCTION: [
    '<ui-call-function name="eval" value="a" />',
    '<ui-call-function name="toString" />',
    '<body id="s"><ui-text id="root" text="{fetch(\'a\')}" /></body>',
    '<body id="s"><ui-text id="root" text="{@eval(\'a\')}" /></body>',
  ],
  ARGUMENTS: [
    '<body id="s"><ui-text id="root" text="{formatNumber(1, 2, true, 4)}" /></body>',
    '<body id="s"><ui-text id="root" text="{formatNumber(value: 1, catalogId: 4)}" /></body>',
    '<ui-call-function name="formatNumber" value="{1}"><script type="application/json" slot="value">2</script></ui-call-function>',
    '<ui-call-function name="formatNumber"><script type="application/json" slot="args">{"__proto__": 1}</script></ui-call-function>',
    '<ui-call-function name="formatNumber"><script type="application/json" slot="constructor">1</script></ui-call-function>',
  ],
  MISPLACED_EVENT: [
    '<body id="s"><ui-text id="root" text="{Event(\'a\')}" /></body>',
    '<body id="s"><ui-button id="root" onclick="{Event(\'a\', {b: Event(\'c\')})}"><ui-text text="a" /></ui-button></body>',
  ],
  CHECKS: [
    '<body id="s"><ui-check-box id="root" label="a" value="{true}" checks="{required()}" /></body>',
  ],
  METADATA: [
    '<body id="s"><ui-text id="root" text="a" metadata="{{extensions: {acme: $/a}}}" /></body>',
  ],
  MIXED_TEXT: [
    '<body id="s"><ui-text id="root" text="Hi {$/name}!" /></body>',
    '<body id="s"><ui-text id="root" text="{$/name}!" /></body>',
    '<body id="s"><ui-text id="root" text="{not closed" /></body>',
  ],
  EXPRESSION: [
    '{}',
    '{$/a + 1}',
    '{$/a ? 1 : 2}',
    '{$/a.b}',
    '{$/a/}',
    '{$//a}',
    '{$}',
    '{$this/name}',
    '{$/a[0]}',
    '{name}',
    '{undefined}',
    '{NaN}',
    '{01}',
    '{.5}',
    '{+1}',
    '{1e999}',
    '{5px}',
    '{`a`}',
    "{'a' 'b'}",
    "{'a}",
    "{'\\u00zz'}",
    "{'a ${ b'}",
    '{[1 2]}',
    '{[1,,2]}',
    '{[,]}',
    '{{a: }}',
    '{{a 1}}',
    '{{1: 2}}',
    '{{...a}}',
    '{() => 1}',
    '{(1)}',
    '{formatNumber(1, decimals: 2)}',
    '{formatNumber(1)()}',
    '{formatNumber(1).a}',
    '{formatNumber(1) as string}',
    '{@}',
    '{a} and {b}',
  ].map((text) => `<body id="s"><ui-text id="root" text="${text}" /></body>`),
  FORBIDDEN_KEY: [
    '{$/__proto__/a}',
    '{$constructor}',
    '{{__proto__: 1}}',
    "{{'constructor': 1}}",
    '{formatNumber(prototype: 1)}',
  ].map((text) => `<body id="s"><ui-text id="root" text="${text}" /></body>`),
  DUPLICATE_KEY: ['<body id="s"><ui-text id="root" text="{{a: 1, a: 2}}" /></body>'],
  DUPLICATE_ARGUMENT: [
    '<body id="s"><ui-text id="root" text="{formatNumber(value: 1, value: 2)}" /></body>',
  ],
};

for (const [code, sources] of Object.entries(REJECTED)) {
  Deno.test(`rejected: ${code}`, () => {
    for (const source of sources) {
      const error = assertThrows(() => compileElemental(source), A2uiElementalError, '', source);
      assertEquals(error.code, `A2UI_ELEMENTAL_${code}`, `${source}: ${error.message}`);
      assert(isA2uiInferenceError(error));
    }
  });
}

Deno.test('a function that takes a message reads it as an argument', () => {
  const checks = (source: string) =>
    components(`<ui-check-box id="root" label="a" value="{$/a}" checks="${source}" />`, BOTH)
      .root!['@checks'];
  assertEquals(checks("{[notify(message: 'x')]}"), [{
    condition: {
      '@call': 'notify',
      args: { value: { '@path': '/a' }, message: 'x' },
      catalogId: OPS,
    },
    message: 'Notify check failed',
  }]);
});

Deno.test('an error says where the problem is', () => {
  const error = assertThrows(
    () => compileElemental('<body id="s">\n  <ui-card id="root">\n    <ui-text  text="{$}" />'),
    A2uiElementalError,
  );
  assertEquals([error.code, error.line, error.column], ['A2UI_ELEMENTAL_UNCLOSED', 2, 3]);
  const second = assertThrows(
    () => compileElemental('<body id="s">\n  <ui-text id="root"  text="{$}" />\n</body>'),
    A2uiElementalError,
  );
  assertEquals([second.line, second.column], [2, 23]);
});

Deno.test('limits', async (t) => {
  const code = (source: string) =>
    assertThrows(() => compileElemental(source), A2uiElementalError).code;
  const nest = (levels: number) =>
    `<body id="s"><ui-card id="root">${'<ui-card>'.repeat(levels - 2)}<ui-text text="a" />${
      '</ui-card>'.repeat(levels - 2)
    }</ui-card></body>`;
  await t.step('levels of elements', () => {
    assertEquals(compileElemental(nest(64)).length, 1);
    assertEquals(code(nest(65)), 'A2UI_ELEMENTAL_TOO_DEEP');
  });
  await t.step('levels of an expression', () => {
    const list = (levels: number) =>
      `<body id="s"><ui-free id="root" a="{${'['.repeat(levels)}${']'.repeat(levels)}}" /></body>`;
    assertEquals(compileElemental(list(64), [OPS_CATALOG]).length, 1);
    const error = assertThrows(() => compileElemental(list(65), [OPS_CATALOG]), A2uiElementalError);
    assertEquals(error.code, 'A2UI_ELEMENTAL_TOO_DEEP');
  });
  await t.step('levels of JSON', () => {
    const script = (levels: number) =>
      `<body id="s"><script type="application/json" path="/a">${'['.repeat(levels)}${
        ']'.repeat(levels)
      }</script></body>`;
    assertEquals(compileElemental(script(64)).length, 1);
    assertEquals(code(script(65)), 'A2UI_ELEMENTAL_TOO_DEEP');
    assertEquals(code(script(100_000)).startsWith('A2UI_ELEMENTAL_'), true);
  });
  await t.step('elements', () => {
    const row = (count: number) =>
      `<body id="s"><ui-row id="root">${'<ui-text text="a" />'.repeat(count - 2)}</ui-row></body>`;
    assertEquals(compileElemental(row(2_000)).length, 1);
    assertEquals(code(row(2_001)), 'A2UI_ELEMENTAL_TOO_MANY');
  });
  await t.step('characters', () => {
    assertEquals(code(' '.repeat(262_145)), 'A2UI_ELEMENTAL_TOO_LONG');
  });
});

Deno.test('names of a catalog that share one notation are an error', () => {
  const collide = (components: A2uiCatalogDefinition['components']) => {
    const error = assertThrows(
      () => compileElemental('<body id="s"></body>', [{ catalogId: 'c', components }]),
      A2uiElementalError,
    );
    assertEquals([error.category, error.code], ['catalog', 'A2UI_ELEMENTAL_NAME_COLLISION']);
  };
  collide({ TextInput: { name: 'TextInput' }, textInput: { name: 'textInput' } });
  collide({ DeleteSurface: { name: 'DeleteSurface' } });
  collide({ A: { name: 'A', properties: { onTap: { kind: 'action' }, tap: { kind: 'action' } } } });
});

Deno.test('a damaged document gives an Elemental error or valid messages, never anything else', () => {
  const source = `<body id="s"><script type="application/json">{"a": {"b": [1]}}</script>
    <ui-column id="root"><ui-list path="{$/a/b}"><template><ui-text text="{$this}" /></template></ui-list>
    <ui-text-field label="N &amp; M" value="{$/a}" checks="{[length(min: 1, message: 'It\\'s')]}" />
    <ui-button onclick="{Event('go', {id: $/a, l: ['x', {k: 1.5}]})}"><ui-text text='Go' /></ui-button>
    </ui-column></body>`;
  assertEquals(compileElemental(source).length, 1);
  const inserts = ['<', '>', '"', "'", '{', '}', '$', '\\', '&', '/', '-->', '</script>', '\n', ''];
  const outcomes = new Set<string>();
  for (let offset = 0; offset < source.length; offset++) {
    for (const insert of inserts) {
      const damaged = source.slice(0, offset) + insert + source.slice(offset + 1);
      let messages: readonly AgentToRendererMessage[];
      try {
        messages = compileElemental(damaged);
      } catch (error) {
        assert(error instanceof A2uiElementalError, `${damaged}\n${error}`);
        outcomes.add(error.category);
        continue;
      }
      assert(messages.length > 0);
      outcomes.add('messages');
    }
  }
  assertEquals([...outcomes].sort(), ['messages', 'parse', 'validation']);
});
