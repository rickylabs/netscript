/** Hostile Elemental documents. The error names the mistake and never repeats a value. */

import { assert, assertEquals, assertThrows } from '@std/assert';
import { type A2uiCatalogDefinition, BASIC_CATALOG_DEFINITION } from '../src/a2ui/mod.ts';
import {
  A2uiElementalError,
  compileElemental,
  createElementalInferenceFormat,
} from '../src/a2ui/elemental/mod.ts';
import { openA2uiInferenceStream } from '../src/a2ui/inference/mod.ts';

const SECRET = 'sk-proj-0123456789abcdefghijABCDEFGHIJ';
const OPS_CATALOG: A2uiCatalogDefinition = {
  catalogId: 'https://acme.example/ops',
  functions: {
    refresh: { name: 'refresh', returnType: 'void', allowedCallers: 'both', argOrder: [] },
    reset: {
      name: 'reset',
      returnType: 'void',
      allowedCallers: 'both',
      argOrder: ['id'],
      requiresUserActivation: true,
    },
    local: { name: 'local', returnType: 'string', allowedCallers: 'renderer', argOrder: ['id'] },
  },
};
const CATALOGS = [BASIC_CATALOG_DEFINITION, OPS_CATALOG];

const body = (content: string) => `<body id="s">${content}</body>`;
const text = (attributes: string) => body(`<ui-text id="root" ${attributes} />`);
const button = (action: string) =>
  body(`<ui-button id="root" onclick="${action}"><ui-text text="Go" /></ui-button>`);
const script = (json: string, attributes = '') =>
  `<script type="application/json"${attributes}>${json}</script>`;

/** Code, document, and the text that the error must not repeat. */
const CASES: Readonly<Record<string, readonly [string, string, string?]>> = {
  'a component that no catalog declares': [
    'A2UI_ELEMENTAL_UNKNOWN_COMPONENT',
    body('<ui-raw-html id="root" html="<b>x</b>" />'),
    '<b>x</b>',
  ],
  'a property that the component does not declare': [
    'A2UI_ELEMENTAL_UNKNOWN_ATTRIBUTE',
    text('text="Hi" onerror="steal()"'),
    'steal()',
  ],
  'an undeclared property of a list item': [
    'A2UI_UNKNOWN_PROPERTY',
    body(
      `<ui-tabs id="root" tabs="{[{title: 'A', child: 'a', srcdoc: 'x'}]}" /><ui-text id="a" text="A" />`,
    ),
  ],
  'a missing required property': ['A2UI_MISSING_PROPERTY', text('')],
  'a missing action': [
    'A2UI_MISSING_PROPERTY',
    body('<ui-button id="root"><ui-text text="Go" /></ui-button>'),
  ],
  'a value outside its enum': [
    'A2UI_INVALID_VALUE',
    text('text="Hi" variant="gigantic"'),
    'gigantic',
  ],
  'an enum value in another case': ['A2UI_INVALID_VALUE', text('text="Hi" variant="Caption"')],
  'a text where a number belongs': ['A2UI_INVALID_VALUE', text('text="Hi" weight="12"')],
  'a binding in a property that takes a literal': [
    'A2UI_FORBIDDEN_BINDING',
    text('text="Hi" variant="{$/v}"'),
  ],
  'a binding in the JSON of such a property': [
    'A2UI_FORBIDDEN_BINDING',
    body(
      `<ui-text id="root" text="Hi">${script('{"@path": "/v"}', ' slot="variant"')}</ui-text>`,
    ),
  ],
  'a function that no catalog declares, in JSON': [
    'A2UI_UNKNOWN_FUNCTION',
    body(
      `<ui-text id="root">${
        script('{"@call": "eval", "args": {"value": "steal()"}}', ' slot="text"')
      }</ui-text>`,
    ),
    'steal()',
  ],
  'a function that no catalog declares, in a map': [
    'A2UI_UNKNOWN_FUNCTION',
    text(`text="{{'@call': 'eval', args: {value: 'steal()'}}}"`),
    'steal()',
  ],
  'an argument that the function does not declare': [
    'A2UI_UNKNOWN_ARGUMENT',
    text(`text="{formatString(value: 'x', locale: 'de')}"`),
  ],
  'a missing argument': ['A2UI_MISSING_ARGUMENT', text('text="{formatCurrency(1)}"')],
  'an argument of another type': [
    'A2UI_INVALID_VALUE',
    text(`text="{formatNumber(1, 'two')}"`),
    'two',
  ],
  'checks on a component that takes none': [
    'A2UI_UNKNOWN_PROPERTY',
    text(`text="Hi" checks="{[required('a')]}"`),
  ],
  'a check that is no condition': [
    'A2UI_INVALID_CHECK',
    body('<ui-check-box id="root" label="a" value="{true}" checks="{[true]}" />'),
  ],
  'a path as an action': ['A2UI_INVALID_ACTION', button('{$/action}')],
  'a text as an action': ['A2UI_INVALID_ACTION', button('steal()'), 'steal()'],
  'an event without a name': ['A2UI_INVALID_ACTION', button('{Event()}')],
  'an event with an unknown argument': ['A2UI_INVALID_ACTION', button("{Event(name: 'a', to: 1)}")],
  'an action with an event and a call': [
    'A2UI_INVALID_ACTION',
    button("{{event: {name: 'a'}, functionCall: openUrl('https://acme.example')}}"),
  ],
  'a function that needs a gesture outside an action': [
    'A2UI_USER_ACTIVATION_REQUIRED',
    text(`text="{openUrl('https://acme.example')}"`),
  ],
  'a protocol key that A2UI does not define': [
    'A2UI_INVALID_VALUE',
    button("{Event('go', {'@script': 'steal()'})}"),
    'steal()',
  ],
  'a prototype key in the data model': ['A2UI_FORBIDDEN_KEY', body(script('{"__proto__": 1}'))],
  'a prototype key deep in a property': [
    'A2UI_FORBIDDEN_KEY',
    body(
      `<ui-button id="root"><ui-text text="Go" />${
        script('{"event": {"name": "a", "context": {"constructor": 1}}}', ' slot="action"')
      }</ui-button>`,
    ),
  ],
  'a prototype segment in the path of a script': [
    'A2UI_FORBIDDEN_KEY',
    body(script('1', ' path="/constructor/prototype/a"')),
  ],
  'a prototype segment in a path that is written as a map': [
    'A2UI_FORBIDDEN_KEY',
    text(`text="{{'@path': '/__proto__/a'}}"`),
  ],
  'a secret in a property': ['A2UI_SECRET', text(`text="${SECRET}"`), SECRET],
  'a secret behind character references': [
    'A2UI_SECRET',
    text(`text="${SECRET.replaceAll('-', '&#45;')}"`),
    SECRET,
  ],
  'a secret behind escapes': [
    'A2UI_SECRET',
    text(`text="{'${SECRET.replaceAll('-', '\\u002d')}'}"`),
    SECRET,
  ],
  'a secret in the data model': [
    'A2UI_SECRET',
    body(script(`{"user": {"token": "${SECRET}"}}`)),
    SECRET,
  ],
  'a secret at a path': ['A2UI_SECRET', body(script(`"${SECRET}"`, ' path="/note"')), SECRET],
  'a secret in an argument of a renderer call': [
    'A2UI_SECRET',
    `<ui-call-function name="formatString" value="${SECRET}" />`,
    SECRET,
  ],
  'a renderer call with an undeclared argument': [
    'A2UI_UNKNOWN_ARGUMENT',
    '<ui-call-function name="refresh" force="{true}" />',
  ],
  'a renderer call that waits for a response': [
    'A2UI_UNKNOWN_ARGUMENT',
    '<ui-call-function name="refresh" want-response="{true}" />',
  ],
  'a renderer call with an undeclared argument in JSON': [
    'A2UI_UNKNOWN_ARGUMENT',
    `<ui-call-function name="refresh">${
      script('{"force": true}', ' slot="args"')
    }</ui-call-function>`,
  ],
  'a renderer call of a function that only the renderer may call': [
    'A2UI_CALLER_NOT_ALLOWED',
    '<ui-call-function name="local" id="x" />',
  ],
  'a renderer call with such a function in an argument': [
    'A2UI_CALLER_NOT_ALLOWED',
    `<ui-call-function name="formatString" value="{local(id: 'x')}" />`,
  ],
  'a renderer call that needs a gesture': [
    'A2UI_USER_ACTIVATION_REQUIRED',
    '<ui-call-function name="reset" />',
  ],
  'a script of a browser': [
    'A2UI_ELEMENTAL_SCRIPT',
    body('<script>steal()</script>'),
    'steal()',
  ],
  'a script without a valid type': [
    'A2UI_ELEMENTAL_SCRIPT',
    body('<script type="application/json;x=1">{}</script>'),
  ],
  'code in a JSON script': [
    'A2UI_ELEMENTAL_JSON',
    body(script('fetch("https://acme.example")')),
    'acme.example',
  ],
  'an event handler in a body': [
    'A2UI_ELEMENTAL_UNKNOWN_ATTRIBUTE',
    '<body id="s" onload="steal()"></body>',
    'steal()',
  ],
};

for (const [name, [code, source, value]] of Object.entries(CASES)) {
  Deno.test(`Elemental rejects ${name}`, () => {
    const error = assertThrows(() => compileElemental(source, CATALOGS), A2uiElementalError);
    assertEquals(error.code, code, error.message);
    if (value !== undefined) assertEquals(error.message.includes(value), false, error.message);

    const format = createElementalInferenceFormat(CATALOGS);
    const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
    const [part] = stream.feed(`<a2ui>${source}</a2ui>`);
    assert(part?.type === 'error');
    assertEquals(part.error.code, code);
    assertEquals(stream.store.listSurfaces(), []);
  });
}
