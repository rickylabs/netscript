/** Macros in the catalog that a model sees: what a format accepts, and what it refuses. */

import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { BASIC_CATALOG_DEFINITION } from '../src/a2ui/mod.ts';
import {
  A2uiExpressError,
  compileExpress,
  createDirectJsonInferenceFormat,
  decompileToExpress,
  generateA2uiPromptSnippet,
} from '../src/a2ui/express/mod.ts';
import {
  a2uiActionParam,
  a2uiChildListParam,
  a2uiDynamicString,
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  eventAction,
  macroParamsObject,
} from '../src/a2ui/macros/mod.ts';

const Panel = defineA2uiMacro({
  name: 'OrderPanel',
  description: 'Order with its rows',
  params: macroParamsObject({
    title: a2uiDynamicString(),
    rows: a2uiChildListParam(),
    onOpen: a2uiActionParam(),
  }, { optional: ['onOpen'] }),
  authorize: () => true,
  expand: ({ title }) => basicComponents.text({ text: title }),
});
const CATALOGS = createA2uiMacroExpander({ macros: [Panel] }).transformCatalogs([
  BASIC_CATALOG_DEFINITION,
]);

Deno.test('a macro takes children, an action and a weight in every format', () => {
  const messages = compileExpress(
    'surface("s")\nroot = OrderPanel($/title, [Text("a"), Text("b")], Event("open"), weight=2)',
    CATALOGS,
  );
  const [message] = messages;
  const root = message && 'createSurface' in message
    ? message.createSurface.components?.find(({ id }) => id === 'root')
    : undefined;
  assertEquals(root?.onOpen, { event: { name: 'open' } });
  assertEquals(root?.rows, ['root_rows_0', 'root_rows_1']);
  assertEquals(root?.weight, 2);
  assertEquals(compileExpress(decompileToExpress(messages, CATALOGS), CATALOGS), messages);
  const json = createDirectJsonInferenceFormat(CATALOGS);
  assertEquals(json.compile(JSON.stringify(messages)), messages);
});

Deno.test('a macro refuses what it does not declare', () => {
  for (
    const source of [
      'root = OrderPanel("a", [], onClose=Event("x"))',
      'root = OrderPanel("a", $/rows)',
      'root = OrderPanel("a", [], $/action)',
      'root = OrderPanel("a", [], weight=$/w)',
    ]
  ) assertThrows(() => compileExpress(source, CATALOGS), A2uiExpressError);
});

Deno.test('the prompt describes the parameters of a macro', () => {
  assertStringIncludes(
    generateA2uiPromptSnippet(CATALOGS),
    '- OrderPanel(title: string$, rows: components, onOpen?: action, weight?: number)',
  );
});

Deno.test('the builders write checks where the protocol has them', () => {
  const node = basicComponents.textField({
    label: 'Name',
    value: dataPath('/name'),
    checks: [{ condition: { '@path': '/ok' }, message: 'No' }],
  });
  assertEquals(node.props['@checks'], [{ condition: { '@path': '/ok' }, message: 'No' }]);
  assertEquals(Object.hasOwn(node.props, 'checks'), false);
  const button = basicComponents.button({ child: 'a', action: eventAction('go') });
  assertEquals(Object.hasOwn(button.props, '@checks'), false);
});
