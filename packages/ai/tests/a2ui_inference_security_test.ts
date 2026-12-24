/**
 * Every hostile message is rejected by the shared check, by each format, by a format of an
 * application and by the stream, and the error never repeats a value.
 */

import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  type A2uiCatalogDefinition,
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import {
  compileExpress,
  createDirectJsonInferenceFormat,
  openA2uiStream,
} from '../src/a2ui/express/mod.ts';
import {
  type A2uiInferenceError,
  assertClosedCatalogMessages,
  openA2uiInferenceStream,
} from '../src/a2ui/inference/mod.ts';

const BASIC = BASIC_CATALOG_DEFINITION.catalogId;
const OPS = 'https://acme.example/ops';
const SECRET = 'sk-proj-0123456789abcdefghijABCDEFGHIJ';

/** Functions with the limits that the Basic Catalog has no example of. */
const OPS_CATALOG: A2uiCatalogDefinition = {
  catalogId: OPS,
  components: {
    Panel: {
      name: 'Panel',
      properties: {
        title: { type: 'string', allowBinding: true },
        meta: { type: 'object', allowBinding: true },
      },
    },
  },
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

interface HostileCase {
  readonly name: string;
  readonly code: string;
  readonly message: unknown;
  /** The same mistake in Express, where the notation can say it. */
  readonly express?: string;
  /** Text that the error must not repeat. */
  readonly value?: string;
}

const screen = (...components: readonly Record<string, unknown>[]) => ({
  version: '1.0',
  createSurface: { surfaceId: 's', catalogId: BASIC, components },
});
const text = (props: Record<string, unknown>) =>
  screen({ id: 'root', component: 'Text', ...props });
const button = (action: unknown) =>
  screen(
    { id: 'root', component: 'Button', child: 'label', action },
    { id: 'label', component: 'Text', text: 'Go' },
  );
const rendererCall = (name: string, args: Record<string, unknown> = {}, catalogId = OPS) => ({
  version: '1.0',
  callRendererFunction: { functionCallId: 'c1', callFunction: { '@call': name, catalogId, args } },
});
const own = (key: string, value: unknown) => JSON.parse(`{"${key}":${JSON.stringify(value)}}`);

const CASES: readonly HostileCase[] = [
  {
    name: 'a component that no catalog declares',
    code: 'A2UI_UNKNOWN_COMPONENT',
    message: screen({ id: 'root', component: 'RawHtml', html: '<b>x</b>' }),
    express: 'root = RawHtml("<b>x</b>")',
    value: '<b>x</b>',
  },
  {
    name: 'a component named like an inherited key',
    code: 'A2UI_UNKNOWN_COMPONENT',
    message: screen({ id: 'root', component: 'toString' }),
    express: 'root = toString()',
  },
  {
    name: 'a property that the component does not declare',
    code: 'A2UI_UNKNOWN_PROPERTY',
    message: text({ text: 'Hi', onclick: 'steal()' }),
    express: 'root = Text("Hi", onclick="steal()")',
    value: 'steal()',
  },
  {
    name: 'a property named like an inherited key',
    code: 'A2UI_UNKNOWN_PROPERTY',
    message: text({ text: 'Hi', hasOwnProperty: 'x' }),
    express: 'root = Text("Hi", hasOwnProperty="x")',
  },
  {
    name: 'an undeclared property of a list item',
    code: 'A2UI_UNKNOWN_PROPERTY',
    message: screen(
      { id: 'root', component: 'Tabs', tabs: [{ title: 'A', child: 'a', srcdoc: 'x' }] },
      { id: 'a', component: 'Text', text: 'A' },
    ),
    express: 'root = Tabs([{title: "A", child: Text("A"), srcdoc: "x"}])',
  },
  {
    name: 'a missing required property',
    code: 'A2UI_MISSING_PROPERTY',
    message: text({}),
    express: 'root = Text()',
  },
  {
    name: 'a value outside its enum',
    code: 'A2UI_INVALID_VALUE',
    message: text({ text: 'Hi', variant: 'gigantic' }),
    express: 'root = Text("Hi", "gigantic")',
    value: 'gigantic',
  },
  {
    name: 'a value of another type',
    code: 'A2UI_INVALID_VALUE',
    message: text({ text: 'Hi', weight: 'heavy' }),
    express: 'root = Text("Hi", weight="heavy")',
    value: 'heavy',
  },
  {
    name: 'a binding in a property that takes a literal',
    code: 'A2UI_FORBIDDEN_BINDING',
    message: text({ text: 'Hi', variant: { '@path': '/v' } }),
    express: 'root = Text("Hi", $/v)',
  },
  {
    name: 'a function that no catalog declares, inside a property',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: text({ text: { '@call': 'eval', args: { value: 'steal()' } } }),
    express: 'root = Text(eval("steal()"))',
    value: 'steal()',
  },
  {
    name: 'an undeclared function deep inside an argument',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: text({
      text: { '@call': 'formatString', args: { value: { '@call': 'fetch', args: {} } } },
    }),
    express: 'root = Text(formatString(fetch()))',
  },
  {
    name: 'an argument that the function does not declare',
    code: 'A2UI_UNKNOWN_ARGUMENT',
    message: text({ text: { '@call': 'formatString', args: { value: 'x', locale: 'de' } } }),
    express: 'root = Text(formatString("x", locale="de"))',
  },
  {
    name: 'a missing argument',
    code: 'A2UI_MISSING_ARGUMENT',
    message: text({ text: { '@call': 'formatCurrency', args: { value: 1 } } }),
    express: 'root = Text(formatCurrency(1))',
  },
  {
    name: 'an argument of another type',
    code: 'A2UI_INVALID_VALUE',
    message: text({ text: { '@call': 'formatNumber', args: { value: 1, decimals: 'two' } } }),
    express: 'root = Text(formatNumber(1, "two"))',
    value: 'two',
  },
  {
    name: 'an undeclared function in a check',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: screen({
      id: 'root',
      component: 'CheckBox',
      label: 'A',
      value: true,
      '@checks': [{ condition: { '@call': 'isAdmin', args: {} }, message: 'No' }],
    }),
    express: 'root = CheckBox("A", true, ?isAdmin("No"))',
  },
  {
    name: 'checks on a component that takes none',
    code: 'A2UI_UNKNOWN_PROPERTY',
    message: text({
      text: 'Hi',
      '@checks': [{ condition: { '@call': 'required', args: { value: 'x' } }, message: 'No' }],
    }),
    express: 'root = Text("Hi", ?required("No"))',
  },
  {
    name: 'an undeclared function in an action',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: button({ functionCall: { '@call': 'deleteAccount', args: {} } }),
    express: 'root = Button(Text("Go"), deleteAccount())',
  },
  {
    name: 'an undeclared function in the context of an event',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: button({ event: { name: 'go', context: { id: { '@call': 'readCookie' } } } }),
    express: 'root = Button(Text("Go"), Event("go", {id: readCookie()}))',
  },
  {
    name: 'a bare binding as an action',
    code: 'A2UI_INVALID_ACTION',
    message: button({ '@path': '/action' }),
    express: 'root = Button(Text("Go"), $/action)',
  },
  {
    name: 'a bare call as an action',
    code: 'A2UI_INVALID_ACTION',
    message: button({ '@call': 'openUrl', args: { url: 'https://acme.example' } }),
  },
  {
    name: 'an action with an event and a call',
    code: 'A2UI_INVALID_ACTION',
    message: button({
      event: { name: 'go' },
      functionCall: { '@call': 'openUrl', args: { url: 'https://acme.example' } },
    }),
  },
  {
    name: 'an event without a name',
    code: 'A2UI_INVALID_ACTION',
    message: button({ event: { context: {} } }),
    express: 'root = Button(Text("Go"), Event())',
  },
  {
    name: 'a function that needs a gesture outside an action',
    code: 'A2UI_USER_ACTIVATION_REQUIRED',
    message: text({ text: { '@call': 'openUrl', args: { url: 'https://acme.example' } } }),
    express: 'root = Text(openUrl("https://acme.example"))',
  },
  {
    name: 'a protocol key that A2UI does not define',
    code: 'A2UI_INVALID_VALUE',
    message: button({ event: { name: 'go', context: { '@script': 'steal()' } } }),
    express: 'root = Button(Text("Go"), Event("go", {"@script": "steal()"}))',
    value: 'steal()',
  },
  {
    name: 'an extra key next to a binding',
    code: 'A2UI_INVALID_VALUE',
    message: button({ event: { name: 'go', context: { id: { '@path': '/id', default: 1 } } } }),
  },
  {
    name: 'an extra key next to a call',
    code: 'A2UI_UNKNOWN_ARGUMENT',
    message: text({ text: { '@call': 'formatString', args: { value: 'x' }, then: 'y' } }),
  },
  {
    name: 'a prototype key inside a property',
    code: 'A2UI_FORBIDDEN_KEY',
    message: button({ event: { name: 'go', context: own('__proto__', { admin: true }) } }),
    express: 'root = Button(Text("Go"), Event("go", {__proto__: {admin: true}}))',
  },
  {
    name: 'a prototype segment in a binding',
    code: 'A2UI_FORBIDDEN_KEY',
    message: text({ text: { '@path': '/constructor/prototype' } }),
    express: 'root = Text($/constructor/prototype)',
  },
  {
    name: 'a prototype key in the data model',
    code: 'A2UI_FORBIDDEN_KEY',
    message: {
      version: '1.0',
      createSurface: { surfaceId: 's', catalogId: BASIC, dataModel: own('__proto__', { a: 1 }) },
    },
    express: 'root = Text("Hi")\n$/__proto__/a = 1',
  },
  {
    name: 'a prototype segment in a data update',
    code: 'A2UI_FORBIDDEN_KEY',
    message: {
      version: '1.0',
      updateDataModel: { surfaceId: 's', path: '/constructor/prototype/a', value: 1 },
    },
    express: 'surface("s")\n$/constructor/prototype/a = 1',
  },
  {
    name: 'a secret in a property',
    code: 'A2UI_SECRET',
    message: text({ text: SECRET }),
    express: `root = Text("${SECRET}")`,
    value: SECRET,
  },
  {
    name: 'a secret in the data model',
    code: 'A2UI_SECRET',
    message: {
      version: '1.0',
      createSurface: { surfaceId: 's', catalogId: BASIC, dataModel: { user: { token: SECRET } } },
    },
    express: `root = Text("Hi")\n$/user/token = "${SECRET}"`,
    value: SECRET,
  },
  {
    name: 'a secret in the metadata of a surface',
    code: 'A2UI_SECRET',
    message: {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: BASIC,
        metadata: { extensions: { acme: { note: SECRET } } },
      },
    },
    express: `surface("s", extensions={acme: {note: "${SECRET}"}})\nroot = Text("Hi")`,
    value: SECRET,
  },
  {
    name: 'a secret in an argument of a renderer call',
    code: 'A2UI_SECRET',
    message: rendererCall('formatString', { value: SECRET }, BASIC),
    express: `formatString("${SECRET}")`,
    value: SECRET,
  },
  {
    name: 'a renderer call of an undeclared function',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: rendererCall('launch'),
    express: 'launch()',
  },
  {
    name: 'a renderer call of a function that only the renderer may call',
    code: 'A2UI_CALLER_NOT_ALLOWED',
    message: rendererCall('local', { id: 'x' }),
    express: 'local("x")',
  },
  {
    name: 'a renderer call with such a function in an argument',
    code: 'A2UI_CALLER_NOT_ALLOWED',
    message: rendererCall('formatString', {
      value: { '@call': 'local', catalogId: OPS, args: { id: 'x' } },
    }, BASIC),
    express: 'formatString(local("x"))',
  },
  {
    name: 'a renderer call that needs a gesture',
    code: 'A2UI_USER_ACTIVATION_REQUIRED',
    message: rendererCall('reset', { id: 'x' }),
    express: 'reset("x")',
  },
  {
    name: 'a renderer call with an undeclared argument',
    code: 'A2UI_UNKNOWN_ARGUMENT',
    message: rendererCall('refresh', { force: true }),
    express: 'refresh(force=true)',
  },
  {
    name: 'a renderer call of a system function',
    code: 'A2UI_UNKNOWN_FUNCTION',
    message: rendererCall('@eval'),
    express: '@eval()',
  },
];

/** A format of an application that forgets every check. */
const careless = (message: unknown) => ({
  name: 'acme-careless',
  catalogs: CATALOGS,
  compile: () => [message as AgentToRendererMessage],
  promptSnippet: () => '',
});

function assertSilent(error: Error, value: string | undefined): void {
  if (value !== undefined) assertEquals(error.message.includes(value), false, error.message);
}

for (const { name, code, message, express, value } of CASES) {
  Deno.test(`every way in rejects ${name}`, () => {
    const messages = [message as AgentToRendererMessage];
    const found = assertThrows(() => assertClosedCatalogMessages(messages, CATALOGS));
    assertEquals((found as A2uiInferenceError).code, code);
    assertSilent(found as Error, value);

    const json = assertThrows(() =>
      createDirectJsonInferenceFormat(CATALOGS).compile(JSON.stringify(messages))
    );
    assertSilent(json as Error, value);

    const stream = openA2uiInferenceStream({
      format: careless(message),
      afterRejectedBlock: 'continue',
    });
    const [part] = stream.feed('<a2ui>x</a2ui>');
    assert(part?.type === 'error');
    assertEquals(part.error.code, code);
    assertEquals(stream.store.listSurfaces(), []);

    if (express !== undefined) {
      assertSilent(assertThrows(() => compileExpress(express, CATALOGS)) as Error, value);
      const open = openA2uiStream({ catalogs: CATALOGS, afterRejectedBlock: 'continue' });
      assertEquals(open.feed(`<a2ui>${express}</a2ui>`)[0]?.type, 'error');
      assertEquals(open.store.listSurfaces(), []);
    }
  });
}

Deno.test('a message that reaches the store without a format is checked too', () => {
  const stored = CASES.filter(({ message }) => {
    const text = JSON.stringify(message);
    return text.includes('callRendererFunction') || text.includes('extensions');
  });
  assertEquals(stored.length, 8);
  for (const { name, message, value } of stored) {
    const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
    const result = store.processMessage(message as AgentToRendererMessage);
    assertEquals(result.ok, false, name);
    if (value !== undefined) assertEquals(JSON.stringify(result).includes(value), false, name);
  }
});

Deno.test('a number that is not finite is rejected', () => {
  const compile = () =>
    createDirectJsonInferenceFormat().compile(
      `{"version":"1.0","createSurface":{"surfaceId":"s","catalogId":"${BASIC}","dataModel":{"n":1e400}}}`,
    );
  assertEquals((assertThrows(compile) as A2uiInferenceError).code, 'A2UI_INVALID_VALUE');
});

Deno.test('plain data may hold the keys that an action has', () => {
  assertClosedCatalogMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: OPS,
        components: [{
          id: 'root',
          component: 'Panel',
          title: 'Log',
          meta: { event: { any: 1 }, '@note': 'free text' },
        }],
        dataModel: { rows: [{ event: 'click', functionCall: 'none', '@tag': 1 }] },
      },
    },
  ], CATALOGS);
});

Deno.test('an update is checked against the catalog of its surface', () => {
  const update: AgentToRendererMessage = {
    version: '1.0',
    updateComponents: {
      surfaceId: 's',
      components: [{ id: 'root', component: 'Panel', title: 'A' }],
    },
  };
  assertClosedCatalogMessages([update], CATALOGS);
  assertClosedCatalogMessages([update], CATALOGS, { surfaceCatalogs: new Map([['s', OPS]]) });
  const error = assertThrows(() =>
    assertClosedCatalogMessages([update], CATALOGS, { surfaceCatalogs: new Map([['s', BASIC]]) })
  );
  assertEquals((error as A2uiInferenceError).code, 'A2UI_UNKNOWN_COMPONENT');
});
