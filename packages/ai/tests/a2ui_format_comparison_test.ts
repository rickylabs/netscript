/**
 * The same screens in all four formats: each one gives the same surface, and the last test has
 * the size of what the model writes and of what it reads first.
 *
 * The count of tokens is lexical: words, parts of names, groups of three digits and signs. It is
 * the same on every machine, and it is no tokenizer of a model, which joins frequent signs. Compare
 * the formats with each other, and measure with the tokenizer of your model before you decide.
 */

import { assert, assertEquals } from '@std/assert';
import {
  type AgentToRendererMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import { createDecisionInferenceFormat, defineA2uiScreen } from '../src/a2ui/decision/mod.ts';
import { createElementalInferenceFormat } from '../src/a2ui/elemental/mod.ts';
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
} from '../src/a2ui/express/mod.ts';
import { openA2uiInferenceStream } from '../src/a2ui/inference/mod.ts';
import { withAbsentKeys } from './fixtures/a2ui_hostile_input.ts';

const CATALOGS = [BASIC_CATALOG_DEFINITION];
const bind = (path: string) => ({ '@path': path });
const call = (name: string, args: Readonly<Record<string, unknown>>) => ({ '@call': name, args });

const order = defineA2uiScreen({
  id: 'order-status',
  description: 'The state of one order with its lines.',
  slots: {
    number: { type: 'text', required: true },
    status: { type: 'choice', options: ['open', 'shipped'], required: true },
    total: { type: 'number', required: true },
    lines: { type: 'list', fields: { name: { type: 'text' }, count: { type: 'number' } } },
  },
  components: [
    { id: 'root', component: 'Card', child: 'content' },
    { id: 'content', component: 'Column', children: ['title', 'status', 'lines', 'total'] },
    {
      id: 'title',
      component: 'Text',
      text: call('formatString', { value: 'Order ${/number}' }),
    },
    { id: 'status', component: 'Text', text: bind('/status'), variant: 'caption' },
    { id: 'lines', component: 'List', children: { componentId: 'line', path: '/lines' } },
    { id: 'line', component: 'Row', justify: 'spaceBetween', children: ['name', 'count'] },
    { id: 'name', component: 'Text', text: bind('name') },
    { id: 'count', component: 'Text', text: call('formatNumber', { value: bind('count') }) },
    {
      id: 'total',
      component: 'Text',
      text: call('formatCurrency', { value: bind('/total'), currency: 'CHF' }),
    },
  ],
});

const required = (path: string, message: string) => ({
  condition: call('required', { value: bind(path) }),
  message,
});
const address = defineA2uiScreen({
  id: 'address-form',
  description: 'A form for a delivery address.',
  slots: {
    street: { type: 'text' },
    zip: { type: 'text' },
    size: { type: 'choice', options: ['S', 'M', 'L'] },
  },
  components: [
    { id: 'root', component: 'Column', children: ['street', 'zip', 'size', 'save'] },
    {
      id: 'street',
      component: 'TextField',
      label: 'Street',
      value: bind('/street'),
      '@checks': [required('/street', 'Enter a street.')],
    },
    {
      id: 'zip',
      component: 'TextField',
      label: 'Zip code',
      value: bind('/zip'),
      '@checks': [{
        condition: call('regex', { value: bind('/zip'), pattern: '^\\d{4,5}$' }),
        message: 'Enter four or five digits.',
      }],
    },
    {
      id: 'size',
      component: 'ChoicePicker',
      label: 'Box',
      options: ['S', 'M', 'L'].map((label) => ({ label, value: label })),
      value: bind('/size'),
      variant: 'mutuallyExclusive',
    },
    {
      id: 'save',
      component: 'Button',
      child: 'save_label',
      action: { event: { name: 'save', context: { zip: bind('/zip') } } },
      variant: 'primary',
    },
    { id: 'save_label', component: 'Text', text: 'Save' },
  ],
});

const confirm = defineA2uiScreen({
  id: 'confirm',
  description: 'Asks before something is done.',
  slots: { question: { type: 'text', required: true } },
  components: [
    { id: 'root', component: 'Column', children: ['question', 'buttons'] },
    { id: 'question', component: 'Text', text: bind('/question') },
    { id: 'buttons', component: 'Row', children: ['yes', 'help'], justify: 'end' },
    { id: 'yes', component: 'Button', child: 'yes_label', action: { event: { name: 'confirm' } } },
    { id: 'yes_label', component: 'Text', text: 'Yes' },
    {
      id: 'help',
      component: 'Button',
      child: 'help_label',
      action: { functionCall: call('openUrl', { url: 'https://acme.example/help' }) },
    },
    { id: 'help_label', component: 'Text', text: 'Help' },
  ],
});

const BLOCKS: Readonly<Record<string, unknown>> = {
  'order-status': {
    screen: 'order-status',
    surfaceId: 'order',
    slots: {
      number: 'A-1042',
      status: 'shipped',
      total: 84.5,
      lines: [{ name: 'Tea', count: 2 }, { name: 'Coffee', count: 1 }],
    },
  },
  'address-form': { screen: 'address-form', surfaceId: 'address', slots: { size: 'M' } },
  confirm: { screen: 'confirm', surfaceId: 'ask', slots: { question: 'Cancel the order?' } },
};

const FORMATS = {
  'direct-json': createDirectJsonInferenceFormat(CATALOGS),
  elemental: createElementalInferenceFormat(CATALOGS),
  express: createExpressInferenceFormat(CATALOGS),
  'decision-model': createDecisionInferenceFormat({ screens: [order, address, confirm] })(CATALOGS),
};
type Name = keyof typeof FORMATS;
const NAMES = Object.keys(FORMATS) as readonly Name[];

const messagesOf = (screen: string): readonly AgentToRendererMessage[] =>
  FORMATS['decision-model'].compile(JSON.stringify(BLOCKS[screen]));

/** Applies messages to an empty store and returns its surfaces, without the order of components. */
function surfaces(messages: readonly AgentToRendererMessage[]): readonly unknown[] {
  const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
  const result = store.processMessages(messages);
  assert(result.ok, JSON.stringify(result.errors));
  return store.listSurfaces().map((id) => {
    const surface = store.getSurface(id)!;
    return { ...surface, components: Object.fromEntries(surface.components) };
  });
}

function countTokens(text: string): number {
  return text.match(/\p{Lu}?\p{Ll}+|\p{Lu}+|\p{N}{1,3}|[^\s\p{L}\p{N}]/gu)?.length ?? 0;
}

for (const screen of Object.keys(BLOCKS)) {
  Deno.test(`every format writes "${screen}" and reads the same surface back`, () => {
    const messages = messagesOf(screen);
    const expected = surfaces(messages);
    for (const name of NAMES) {
      const format = FORMATS[name];
      const source = format.decompile!(messages);
      assertEquals(format.decompile!(withAbsentKeys(messages)), source, name);
      assertEquals(surfaces(format.compile(source)), expected, `${name}\n${source}`);

      const stream = openA2uiInferenceStream({ format });
      for (const chunk of `Text. <a2ui>${source}</a2ui>`.match(/[\s\S]{1,7}/g)!) stream.feed(chunk);
      stream.close();
      assertEquals(stream.store.listSurfaces().length, 1, name);
      assertEquals(format.decompile!(format.compile(source)), source, name);
    }
  });
}

Deno.test('the sizes of the formats', () => {
  const screens = Object.keys(BLOCKS);
  const sizes = Object.fromEntries(NAMES.map((name) => {
    const written = screens.map((screen) => FORMATS[name].decompile!(messagesOf(screen)));
    return [name, {
      tokens: written.map(countTokens),
      characters: written.map((source) => source.length),
    }];
  }));
  // A change of a writer changes these numbers. Update them with it.
  assertEquals(sizes, {
    'direct-json': { tokens: [535, 560, 368], characters: [1044, 1072, 746] },
    elemental: { tokens: [310, 272, 198], characters: [787, 652, 512] },
    express: { tokens: [171, 160, 107], characters: [467, 393, 300] },
    'decision-model': { tokens: [91, 34, 35], characters: [168, 68, 79] },
  });

  const prompts = Object.fromEntries(
    NAMES.map((name) => [name, countTokens(FORMATS[name].promptSnippet())]),
  ) as Readonly<Record<Name, number>>;
  // Only the screens of an application are in the prompt of the decision model, not the catalog.
  assert(prompts['decision-model'] < prompts.express / 3);
  // The interfaces of Elemental cost more to read than the signatures of Express.
  assert(prompts.elemental > prompts.express && prompts.elemental < prompts.express * 1.5);
});
