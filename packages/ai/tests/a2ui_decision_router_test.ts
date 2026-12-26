/** The decision router: one test for each outcome, and what the model gets to see. */

import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import type { A2uiCatalogDefinition } from '../src/a2ui/mod.ts';
import { A2uiInferenceError } from '../src/a2ui/inference/mod.ts';
import {
  type A2uiDecisionAnswer,
  type A2uiDecisionModel,
  type A2uiDecisionOutcome,
  type A2uiDecisionQuestion,
  type A2uiDecisionRequest,
  createA2uiDecisionRouter,
  defineA2uiScreen,
} from '../src/a2ui/decision/mod.ts';

const order = defineA2uiScreen({
  id: 'order-status',
  description: 'The state of one order.',
  slots: {
    number: { type: 'text', description: 'Order number', required: true },
    status: { type: 'choice', options: ['open', 'shipped'], required: true },
    isLate: { type: 'boolean', description: 'The order is late' },
    total: { type: 'number', from: '/order/total' },
    lines: { type: 'list', fields: { name: { type: 'text' } }, maxItems: 5 },
  },
  components: [
    { id: 'root', component: 'Column', children: ['number', 'status', 'lines'] },
    { id: 'number', component: 'Text', text: { '@path': '/number' } },
    { id: 'status', component: 'Text', text: { '@path': '/status' } },
    { id: 'lines', component: 'List', children: { componentId: 'line', path: '/lines' } },
    { id: 'line', component: 'Text', text: { '@path': 'name' } },
  ],
});
const FACTS = {
  order: {
    number: '8492',
    total: 12.5,
    lines: [{ name: 'Tea', internalMargin: 0.4 }],
  },
};

type Script = Readonly<Record<string, readonly [boolean | string, number]>>;
const GOOD: Script = {
  needed: [true, 0.95],
  screen: ['order-status', 0.9],
  number: ['/order/number', 0.8],
  status: ['shipped', 0.85],
  isLate: [false, 0.99],
  lines: ['/order/lines', 0.9],
};

/** A model that answers from a script and records what it was asked. */
function scripted(changes: Script = {}) {
  const requests: A2uiDecisionRequest[] = [];
  const script = { ...GOOD, ...changes };
  const model: A2uiDecisionModel = {
    decide(request) {
      requests.push(request);
      return Promise.resolve(request.questions.map(({ id }) => {
        const [value, confidence] = script[id]!;
        return { id, value, confidence };
      }));
    },
  };
  return { model, requests };
}

const route = (model: A2uiDecisionModel, facts: Record<string, unknown> = FACTS) =>
  createA2uiDecisionRouter({ screens: [order], model, timeoutMs: 200 }).route({
    state: 'Where is order 8492?',
    facts,
    surfaceId: 's1',
  });
const reasonOf = (outcome: A2uiDecisionOutcome) =>
  outcome.kind === 'fallback' ? outcome.reason : outcome.kind;

Deno.test('a sure model gives a screen with values from the facts', async () => {
  const { model, requests } = scripted();
  const outcome = await route(model);
  assert(outcome.kind === 'surface');
  assertEquals([outcome.screen, outcome.surfaceId, outcome.confidence], [
    'order-status',
    's1',
    0.8,
  ]);
  const [message] = outcome.messages;
  assert(message && 'createSurface' in message);
  assertEquals(message.createSurface.dataModel, {
    number: '8492',
    status: 'shipped',
    isLate: false,
    total: 12.5,
    lines: [{ name: 'Tea' }],
  });
  assertEquals(requests.length, 2);
});

Deno.test('the model sees candidates and no question about a fixed pointer', async () => {
  const { model, requests } = scripted();
  await route(model, { ...FACTS, note: `${'long '.repeat(40)}` });
  const questions = new Map(requests[1]!.questions.map((question) => [question.id, question]));
  assertEquals([...questions.keys()], ['number', 'status', 'isLate', 'lines']);
  const number = questions.get('number') as A2uiDecisionQuestion & { kind: 'choice' };
  assertEquals(number.options.map(({ id }) => id), [
    '/order/number',
    '/order/lines/0/name',
    '/note',
    'none',
  ]);
  assertEquals(number.options[2]!.description.length, 80);
  assertEquals(JSON.stringify(requests).includes('null'), false);
});

Deno.test('a caller can name the screen, and the first questions are skipped', async () => {
  const { model, requests } = scripted();
  const router = createA2uiDecisionRouter({ screens: [order], model });
  const outcome = await router.route({ state: 'x', facts: FACTS, screen: 'order-status' });
  assert(outcome.kind === 'surface');
  assertEquals(outcome.surfaceId.startsWith('order-status-'), true);
  assertEquals(requests.length, 1);
  assertEquals(reasonOf(await router.route({ state: 'x', screen: 'constructor' })), 'no-screen');
});

Deno.test('a screen that the renderer cannot show is not an option', async () => {
  const { model, requests } = scripted();
  const other: A2uiCatalogDefinition = { catalogId: 'https://acme.example/other', components: {} };
  const router = createA2uiDecisionRouter({ screens: [order], model });
  const request = { state: 'x', facts: FACTS, catalogs: [other] };
  assertEquals(reasonOf(await router.route(request)), 'no-screen');
  assertEquals(reasonOf(await router.route({ ...request, screen: 'order-status' })), 'no-screen');
  assertEquals(requests, []);
});

const OUTCOMES: Readonly<Record<string, readonly [string, Script]>> = {
  'no screen is needed': ['text', { needed: [false, 0.9] }],
  'the model doubts that a screen is needed': ['low-confidence', { needed: [false, 0.5] }],
  'the model doubts the screen': ['low-confidence', { screen: ['order-status', 0.69] }],
  'no screen fits': ['low-confidence', { screen: ['none', 0.99] }],
  'the model doubts a required slot': ['missing-slot', { number: ['/order/number', 0.3] }],
  'no candidate fits a required slot': ['missing-slot', { number: ['none', 0.99] }],
  'the model names an unknown screen': ['invalid-answer', { screen: ['admin', 0.99] }],
  'the model invents a pointer': ['invalid-answer', { number: ['/order/total', 0.99] }],
  'the model writes a value': ['invalid-answer', { status: ['lost', 0.99] }],
  'the answer has another kind': ['invalid-answer', { needed: ['true', 0.99] }],
  'the confidence is above 1': ['invalid-answer', { needed: [true, 1.1] }],
  'the confidence is no number': ['invalid-answer', { needed: [true, NaN] }],
};

for (const [name, [reason, script]] of Object.entries(OUTCOMES)) {
  Deno.test(`the outcome is ${reason} when ${name}`, async () => {
    assertEquals(reasonOf(await route(scripted(script).model)), reason);
  });
}

Deno.test('an optional slot with a low confidence is left out', async () => {
  const outcome = await route(scripted({ isLate: [true, 0.2], lines: ['none', 0.9] }).model);
  assert(outcome.kind === 'surface');
  const [message] = outcome.messages;
  assert(message && 'createSurface' in message);
  assertEquals(Object.keys(message.createSurface.dataModel ?? {}).sort(), [
    'number',
    'status',
    'total',
  ]);
});

Deno.test('a required slot without a candidate needs no second question', async () => {
  const { model, requests } = scripted();
  assertEquals(reasonOf(await route(model, { order: { total: 1 } })), 'missing-slot');
  assertEquals(requests.length, 1);
});

Deno.test('more than 64 candidates are too many', async () => {
  const facts = { names: Array.from({ length: 65 }, (_, index) => `n${index}`) };
  assertEquals(reasonOf(await route(scripted().model, facts)), 'too-many-candidates');
});

Deno.test('answers that are missing, doubled or no answers are invalid', async () => {
  const replies: readonly unknown[] = [
    [],
    undefined,
    'yes',
    [{ id: 'needed', value: true, confidence: 1 }],
    [
      { id: 'needed', value: true, confidence: 1 },
      { id: 'needed', value: true, confidence: 1 },
    ],
    [
      { id: 'needed', value: true, confidence: 1 },
      { id: '__proto__', value: true, confidence: 1 },
    ],
  ];
  for (const reply of replies) {
    const decide = () => Promise.resolve(reply as readonly A2uiDecisionAnswer[]);
    assertEquals(reasonOf(await route({ decide })), 'invalid-answer', JSON.stringify(reply));
  }
});

Deno.test('a model that throws, rejects or hangs gives a fallback', async () => {
  const models: readonly A2uiDecisionModel[] = [
    {
      decide() {
        throw new Error('no key');
      },
    },
    { decide: () => Promise.reject(new Error('offline')) },
    { decide: () => new Promise(() => {}) },
  ];
  for (const model of models) assertEquals(reasonOf(await route(model)), 'model-error');
});

Deno.test('the caller can stop a request', async () => {
  const { model, requests } = scripted();
  const router = createA2uiDecisionRouter({ screens: [order], model });
  const stopped = AbortSignal.abort(new Error('gone'));
  await assertRejects(() => router.route({ state: 'x', signal: stopped }), Error, 'gone');
  assertEquals(requests, []);

  const controller = new AbortController();
  let seen: AbortSignal | undefined;
  const hanging = createA2uiDecisionRouter({
    screens: [order],
    model: {
      decide(_request, { signal }) {
        seen = signal;
        controller.abort(new Error('later'));
        return new Promise(() => {});
      },
    },
  });
  const running = hanging.route({ state: 'x', signal: controller.signal });
  await assertRejects(() => running, Error, 'later');
  assertEquals(seen?.aborted, true);
});

Deno.test('a secret or data that is not plain stops the request before the model', async () => {
  const { model, requests } = scripted();
  const secret = 'sk-proj-0123456789abcdefghijABCDEFGHIJ';
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  let deep: Record<string, unknown> = {};
  for (let level = 0; level < 9; level++) deep = { deep };
  const cases: readonly Record<string, unknown>[] = [
    { note: secret },
    cycle,
    JSON.parse('{"__proto__":{"admin":true}}'),
    { deep },
    { many: Array(10_001).fill(0) },
    { n: Infinity },
  ];
  for (const facts of cases) {
    const error = await assertRejects(() => route(model, facts), A2uiInferenceError);
    assertEquals(error.code, 'A2UI_DECISION_FACTS_REJECTED');
    assertEquals(error.message.includes(secret), false);
  }
  const router = createA2uiDecisionRouter({ screens: [order], model });
  await assertRejects(() => router.route({ state: `my key is ${secret}` }), A2uiInferenceError);
  assertEquals(requests, []);
});

Deno.test('an ID that no surface can have stops the request before the model', async () => {
  const { model, requests } = scripted();
  const router = createA2uiDecisionRouter({ screens: [order], model });
  for (const surfaceId of ['', '__proto__', 'constructor', 'ghp_12345678901234567890']) {
    const error = await assertRejects(
      () => router.route({ state: 'Where is it?', facts: FACTS, surfaceId }),
      A2uiInferenceError,
    );
    assertEquals(error.code, 'A2UI_DECISION_INVALID_SURFACE_ID');
    assertEquals(error.message.includes('ghp_'), false);
  }
  assertEquals(requests.length, 0);
});

Deno.test('the options of a router are checked', () => {
  const { model } = scripted();
  for (const minConfidence of [-0.1, 1.1, NaN]) {
    assertThrows(
      () => createA2uiDecisionRouter({ screens: [order], model, minConfidence }),
      RangeError,
    );
  }
});
