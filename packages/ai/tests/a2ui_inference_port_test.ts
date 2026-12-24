/** The port itself: formats of an application, names, streaming and the prompts. */

import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  type A2uiCatalogDefinition,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
} from '../src/a2ui/mod.ts';
import * as express from '../src/a2ui/express/mod.ts';
import {
  A2UI_MAX_BLOCK_LENGTH,
  A2uiInferenceError,
  type A2uiInferenceFormat,
  type A2uiStreamPart,
  defineA2uiInferenceFormat,
  openA2uiInferenceStream,
} from '../src/a2ui/inference/mod.ts';
import {
  asMessages,
  assertLinearTime,
  assertWritesOnlyItsLimits,
} from './fixtures/a2ui_hostile_input.ts';

const CATALOGS = [BASIC_CATALOG_DEFINITION];
const greeting = (text: string, surfaceId = 'line'): AgentToRendererMessage => ({
  version: '1.0',
  createSurface: {
    surfaceId,
    catalogId: BASIC_CATALOG_DEFINITION.catalogId,
    components: [{ id: 'root', component: 'Text', text }],
  },
});
const line: A2uiInferenceFormat = {
  name: 'acme-line',
  catalogs: CATALOGS,
  compile: (source) => [greeting(source.trim())],
  promptSnippet: () => 'Write one line.',
};

/** Joins prose that a chunk border splits, so that two runs can be compared. */
function joinText(parts: readonly A2uiStreamPart[]): unknown[] {
  const out: unknown[] = [];
  let text = '';
  for (const part of parts) {
    if (part.type === 'text') {
      text += part.text;
      continue;
    }
    if (text) out.push(text);
    text = '';
    out.push(part.type === 'a2ui' ? part.messages : part.error.code);
  }
  if (text) out.push(text);
  return out;
}

function readIn(size: number, response: string, format: A2uiInferenceFormat) {
  const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
  const parts: A2uiStreamPart[] = [];
  for (let at = 0; at < response.length; at += size) {
    parts.push(...stream.feed(response.slice(at, at + size)));
  }
  parts.push(...stream.close());
  return joinText(parts);
}

Deno.test('the Express entry still exports what it exported before the port moved', () => {
  assertEquals(
    [
      'A2uiExpressError',
      'ExpressCatalogError',
      'ExpressForbiddenDatabindingError',
      'ExpressIdCollisionError',
      'ExpressValidationError',
      'ParseError',
      'compileExpress',
      'createDirectJsonInferenceFormat',
      'createExpressInferenceFormat',
      'decompileToExpress',
      'generateA2uiPromptSnippet',
      'isA2uiExpressError',
      'openA2uiStream',
      'parseExpressProgram',
      'tokenizeExpress',
    ].filter((name) => !Object.hasOwn(express, name)),
    [],
  );
  assertEquals(express.A2uiExpressError, A2uiInferenceError);
});

Deno.test('a format of an application reads a response', () => {
  const format = defineA2uiInferenceFormat(line);
  const stream = openA2uiInferenceStream({ format });
  const parts = stream.feed('Here: <a2ui>Ready</a2ui> Done.');
  assertEquals(joinText([...parts, ...stream.close()]), ['Here: ', [greeting('Ready')], ' Done.']);
  assertEquals(stream.store.getSurface('line')?.isRootReady, true);
});

Deno.test('a defined format checks its own result, also without a stream', () => {
  const format = defineA2uiInferenceFormat({
    ...line,
    compile: () => [{
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: BASIC_CATALOG_DEFINITION.catalogId,
        components: [{ id: 'root', component: 'Script', source: 'x' }],
      },
    }],
  });
  const error = assertThrows(() => format.compile(''), A2uiInferenceError);
  assertEquals(error.code, 'A2UI_UNKNOWN_COMPONENT');
});

Deno.test('names of formats are checked', () => {
  const codeOf = (name: string) =>
    assertThrows(() => defineA2uiInferenceFormat({ ...line, name }), A2uiInferenceError).code;
  for (const name of ['express', 'direct-json', 'decision-model', 'elemental']) {
    assertEquals(codeOf(name), 'A2UI_FORMAT_NAME_RESERVED');
  }
  for (const name of ['', 'Acme', 'acme line', 'acme_line', '-acme', 'acme-', '__proto__']) {
    assertEquals(codeOf(name), 'A2UI_FORMAT_NAME_INVALID');
  }
  assertEquals(defineA2uiInferenceFormat({ ...line, name: 'acme.line-2' }).name, 'acme.line-2');
  const empty = assertThrows(
    () => defineA2uiInferenceFormat({ ...line, catalogs: [] }),
    A2uiInferenceError,
  );
  assertEquals(empty.code, 'A2UI_FORMAT_NO_CATALOG');
});

const RESPONSES: Readonly<Record<string, readonly [A2uiInferenceFormat, string]>> = {
  express: [
    express.createExpressInferenceFormat(CATALOGS),
    'Intro\n```\n<a2ui>surface("a")\nroot = Text("tag </a2ui> in a string", "body") /* </a2ui> */\n' +
    '$/n = 1</a2ui>\n```\nmiddle < a <a2u <a2ui>surface("b")\nroot = Nope()</a2ui> end ' +
    '<a2ui>surface("a", update=true)\nroot = Text("again")</a2ui>',
  ],
  'direct-json': [
    express.createDirectJsonInferenceFormat(CATALOGS),
    `Intro <a2ui>${JSON.stringify([greeting('tag </a2ui> in a string')])}</a2ui> middle ` +
    '<a2ui>[{"version":"1.0"}]</a2ui> end',
  ],
  'a format without a scanner': [line, 'Intro <a2ui>one</a2ui> middle <a2ui>two</a2ui>'],
};

for (const [name, [format, response]] of Object.entries(RESPONSES)) {
  Deno.test(`the size of the chunks does not change the result: ${name}`, () => {
    const whole = readIn(response.length, response, format);
    assert(whole.length > 3);
    for (const size of [1, 2, 3, 7, 13]) assertEquals(readIn(size, response, format), whole);
  });
}

Deno.test('a scanner gets every part of a block once and in order', () => {
  const seen: string[] = [];
  const format: A2uiInferenceFormat = {
    ...line,
    compile: (source) => [greeting('a', source)],
    createBlockScanner: () => {
      let length = 0;
      return {
        scan(chunk) {
          seen.push(chunk);
          const end = chunk.indexOf('</a2ui>');
          length += chunk.length;
          return end === -1 ? -1 : length - chunk.length + end;
        },
      };
    },
  };
  const stream = openA2uiInferenceStream({ format });
  const parts = ['a <a2ui>on', 'e t', 'wo', '</a2ui> b <a2ui>three</a2ui> c']
    .flatMap((chunk) => stream.feed(chunk));
  assertEquals(seen, ['on', 'e t', 'wo', '</a2ui> b <a2ui>three</a2ui> c', 'three</a2ui> c']);
  assertEquals(joinText([...parts, ...stream.close()]), [
    'a ',
    [greeting('a', 'one two')],
    ' b ',
    [greeting('a', 'three')],
    ' c',
  ]);
});

Deno.test('closing tags inside a text cost no more than other text', () => {
  const [json, text] = [
    express.createDirectJsonInferenceFormat,
    express.createExpressInferenceFormat,
  ];
  assertLinearTime(text(CATALOGS), (tags) => `root = Text("${tags}")`);
  assertLinearTime(text(CATALOGS), (tags) => `/*${tags}*/root = Text("a")`);
  assertLinearTime(json(CATALOGS), (tags) => JSON.stringify([greeting(tags)]));
});

Deno.test('Express and Direct JSON write only what they can read', () => {
  assertWritesOnlyItsLimits(express.createExpressInferenceFormat(CATALOGS));
  const json = express.createDirectJsonInferenceFormat(CATALOGS);
  assertWritesOnlyItsLimits(json);
  // An agent function that returns nothing answers with `null`.
  const answer = (value: unknown) =>
    asMessages({ version: '1.0', agentFunctionResponse: { functionCallId: 'c', value } });
  assertEquals(json.compile(json.decompile!(answer(undefined))), answer(null));
});

Deno.test('a response that stops anywhere inside a block emits nothing of it', () => {
  const [format, response] = RESPONSES.express!;
  const start = response.indexOf('<a2ui>') + '<a2ui>'.length;
  const end = response.indexOf('</a2ui>', response.indexOf('$/n'));
  for (let cut = start; cut < end + '</a2ui>'.length; cut++) {
    const stream = openA2uiInferenceStream({ format, afterRejectedBlock: 'continue' });
    const parts = [...stream.feed(response.slice(0, cut)), ...stream.close()];
    assertEquals(joinText(parts), ['Intro\n', 'A2UI_STREAM_TRUNCATED'], `cut at ${cut}`);
    const last = parts.at(-1);
    assert(last?.type === 'error' && last.truncated);
    assertEquals(last.error.partialResults, [{ type: 'text', text: 'Intro\n', isFinal: true }]);
    assertEquals(stream.store.listSurfaces(), []);
  }
});

Deno.test('a closing tag in an unfinished string does not end the block', () => {
  const stream = openA2uiInferenceStream({ format: RESPONSES.express![0] });
  assertEquals(stream.feed('<a2ui>root = Text("open </a2ui> and more'), []);
  const error = assertThrows(() => stream.close(), A2uiInferenceError);
  assertEquals([error.code, error.truncated], ['A2UI_STREAM_TRUNCATED', true]);
});

Deno.test('a block that is too long ends the stream', () => {
  const stream = openA2uiInferenceStream({
    format: line,
    maxBlockLength: 10,
    afterRejectedBlock: 'continue',
  });
  const parts = [
    ...stream.feed('<a2ui>0123456789</a2ui>'),
    ...stream.feed('<a2ui>0123456789'),
    ...stream.feed('0123456789</a2ui> <a2ui>later</a2ui>'),
    ...stream.close(),
  ];
  assertEquals(joinText(parts), [[greeting('0123456789')], 'A2UI_BLOCK_TOO_LONG']);
  assertEquals(A2UI_MAX_BLOCK_LENGTH, 262_144);
});

Deno.test('a rejected block leaves the store as it was', () => {
  const stream = openA2uiInferenceStream({
    format: express.createExpressInferenceFormat(CATALOGS),
    afterRejectedBlock: 'continue',
  });
  stream.feed('<a2ui>surface("a")\nroot = Text("one")\n$/n = 1</a2ui>');
  const before = structuredClone(stream.store.getSurface('a')?.dataModel);
  const parts = stream.feed(
    '<a2ui>surface("a", update=true)\n$/n = 2\nsurface("a")\nroot = Text("again")</a2ui>',
  );
  assertEquals(parts[0]?.type, 'error');
  assertEquals(stream.store.getSurface('a')?.dataModel, before);
});

Deno.test('an error of another class is wrapped, and its text stays private', () => {
  const cause = new TypeError('internal detail');
  const stream = openA2uiInferenceStream({
    format: {
      ...line,
      compile: () => {
        throw cause;
      },
    },
  });
  const error = assertThrows(() => stream.feed('<a2ui>x</a2ui>'), A2uiInferenceError);
  assertEquals([error.code, error.cause], ['A2UI_PARSE_ERROR', cause]);
  assertEquals(error.message.includes('internal detail'), false);
  assertThrows(() => stream.feed('more'), A2uiInferenceError, 'closed');
});

Deno.test('the Express rules in the prompt compile', () => {
  const catalog: A2uiCatalogDefinition = {
    catalogId: 'https://acme.example/demo',
    components: {
      Parent: { name: 'Parent', properties: { children: { kind: 'childList' } } },
      Other: {
        name: 'Other',
        checkable: true,
        properties: {
          value: { type: 'string' },
          size: { type: 'string', enum: ['small'], allowBinding: false },
          action: { kind: 'action' },
        },
      },
    },
    functions: BASIC_CATALOG_DEFINITION.functions!,
  };
  const prompt = express.generateA2uiPromptSnippet([catalog]);
  const source = [
    'surface("orders")',
    'root = Parent([first, Other("Text"), rows])',
    'first = Other(_, size="small", ?required("Enter a name"))',
    'rows = Parent(_template($/items, row))',
    'row = Other($name, action=Event("save", {id: $/id}))',
    '$/user/name = "Ada"',
    'surface("orders", update=true)',
    'first = Other(r"C:\\x")',
    'deleteSurface("orders")',
  ];
  assertEquals(express.compileExpress(source.join('\n'), [catalog]).length, 3);
  for (
    const taught of [
      '`root = Parent([first, Other("Text")])`',
      '`size="small"`',
      '`_template($/items, row)`',
      '`Event("save", {id: $/id})`',
      '`?required("Enter a name")`',
      '`surface("orders", update=true)`',
      '- Other(value?: string$, size?: "small", action?: action) (takes checks)',
      '- openUrl(url) -> void (in an action only)',
    ]
  ) assertStringIncludes(prompt, taught);
});

Deno.test('the Direct JSON rules in the prompt compile', () => {
  const prompt = express.createDirectJsonInferenceFormat(CATALOGS).promptSnippet();
  // The rules show each form as code. A form with an ellipsis is only a pattern.
  const shown = [...prompt.matchAll(/`(\{"[^`…]*\})`/g)].map(([, form]) => JSON.parse(form!));
  const [template, binding] = ['componentId', '@path'].map((key) =>
    shown.find((form) => Object.hasOwn(form, key))
  );
  const update = shown.find((form) => Object.hasOwn(form, 'updateDataModel'));
  const removal = shown.find((form) => Object.hasOwn(form, 'deleteSurface'));
  const components = [
    { id: 'root', component: 'List', children: template },
    { id: template.componentId, component: 'Text', text: binding },
  ];
  const messages = [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'orders',
        catalogId: BASIC_CATALOG_DEFINITION.catalogId,
        components,
      },
    },
    update,
    removal,
  ];
  const format = express.createDirectJsonInferenceFormat(CATALOGS);
  assertEquals<unknown>(format.compile(JSON.stringify(messages)), messages);
  assertStringIncludes(prompt, 'in place of a list of child IDs repeats `row` for every item');
});

Deno.test('the prompt follows the options of the compiler', () => {
  const catalogId = 'https://acme.example/second';
  const catalogs = [BASIC_CATALOG_DEFINITION, {
    catalogId,
    components: { Text: { name: 'Text', properties: { text: { type: 'string' } } } },
  }];
  const format = express.createExpressInferenceFormat(catalogs, { defaultCatalogId: catalogId });
  const example = format.compile('surface("s")\nroot = Text("a")');
  const prompt = format.promptSnippet([example]);
  assertStringIncludes(prompt, '<a2ui>\nsurface("s")\nroot = Text("a")\n</a2ui>');
  // A name belongs to the default catalog first, so the prompt lists that one first.
  assert(
    prompt.indexOf(`(${catalogId})`) < prompt.indexOf(`(${BASIC_CATALOG_DEFINITION.catalogId})`),
  );
});

Deno.test('the prompt names what several catalogs share', () => {
  const second: A2uiCatalogDefinition = {
    catalogId: 'https://acme.example/second',
    components: { Text: { name: 'Text', properties: { text: { type: 'string' } } } },
  };
  for (const format of ['express', 'direct-json'] as const) {
    const prompt = express.generateA2uiPromptSnippet([BASIC_CATALOG_DEFINITION, second], {
      format,
    });
    assertStringIncludes(prompt, 'Several catalogs declare `Text`.');
    assertEquals(
      express.generateA2uiPromptSnippet(CATALOGS, { format }).includes('Several catalogs'),
      false,
    );
  }
});
