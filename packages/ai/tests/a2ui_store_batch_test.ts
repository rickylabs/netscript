/** The surface store applies a batch as one unit, and formats apply each block that way. */

import { assert, assertEquals, assertStrictEquals } from '@std/assert';
import { type A2uiSurfaceStore, createA2uiSurfaceStore } from '../src/a2ui/mod.ts';
import { openA2uiStream } from '../src/a2ui/express/mod.ts';
import { BASIC, CATALOGS, surface } from './fixtures/a2ui_hostile_input.ts';

const TEXT = { id: 'root', component: 'Text', text: 'a' };
const write = (path: string, value: unknown) => ({
  version: '1.0',
  updateDataModel: { surfaceId: 's', path, value },
});
const addText = (id: string) => ({
  version: '1.0',
  updateComponents: { surfaceId: 's', components: [{ ...TEXT, id }] },
});

const CALL = {
  version: '1.0',
  callRendererFunction: {
    functionCallId: 'c',
    callFunction: { '@call': 'required', catalogId: BASIC, args: { value: 'a' } },
  },
};

function openStore(options: Parameters<typeof createA2uiSurfaceStore>[0] = {}) {
  const store = createA2uiSurfaceStore({ catalogs: CATALOGS, ...options });
  assert(store.processMessage(surface(TEXT)).ok);
  const heard: string[] = [];
  store.subscribe((surfaceId, state) =>
    heard.push(`${surfaceId} ${JSON.stringify(state?.dataModel)}`)
  );
  return { store, heard };
}

Deno.test('a batch changes a surface once, after its last message', () => {
  const { store, heard } = openStore();
  const { ok } = store.processBatch!([
    write('/a', 1),
    addText('b'),
    write('/c', [1]),
    write('/c/1', 2),
  ]);
  assert(ok);
  assertEquals(heard, ['s {"a":1,"c":[1,2]}']);
  assertEquals([...store.getSurface('s')!.components.keys()], ['root', 'b']);
});

Deno.test('a batch with one invalid message changes nothing', () => {
  const invalid: readonly unknown[] = [
    write('/password', 'hunter2'),
    write('/rows/x', 1),
    { version: '1.0', deleteSurface: { surfaceId: 'other' } },
    { version: '1.0', deleteSurface: {} },
    addText('__proto__'),
  ];
  const calls: unknown[] = [];
  const { store, heard } = openStore({ onCallRendererFunction: (message) => calls.push(message) });
  assert(store.processMessage(write('/rows', [1])).ok);
  const before = store.getSurface('s');
  heard.length = 0;
  for (const message of invalid) {
    const { ok, errors } = store.processBatch!([write('/rows/0', 2), addText('b'), CALL, message]);
    assert(!ok, JSON.stringify(message));
    assertEquals(errors.length, 1);
    assertStrictEquals(store.getSurface('s'), before);
  }
  assertEquals(before!.dataModel, { rows: [1] });
  assertEquals([heard, calls], [[], []]);
});

Deno.test('a batch can delete a surface and create it again', () => {
  const { store, heard } = openStore();
  const remove = { version: '1.0', deleteSurface: { surfaceId: 's' } };
  assert(store.processBatch!([write('/a', 1), remove, surface(TEXT), write('/b', 2)]).ok);
  assertEquals(heard, ['s {"b":2}']);
  assert(store.processBatch!([remove]).ok);
  assertEquals(store.getSurface('s'), undefined);
});

Deno.test('a call in a batch sees the surfaces as they are at its place', () => {
  const seen: unknown[] = [];
  const { store } = openStore({
    onCallRendererFunction: () => seen.push(store.getSurface('s')!.dataModel),
  });
  assert(store.processBatch!([write('/a/b', 1), CALL, write('/a/b', 2), CALL]).ok);
  assertEquals(seen, [{ a: { b: 1 } }, { a: { b: 2 } }]);
});

Deno.test('a listener never sees a part of a batch', () => {
  const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
  const heard: string[] = [];
  store.subscribe((surfaceId) => heard.push(`${surfaceId} of ${store.listSurfaces()}`));
  const create = (surfaceId: string) => ({
    version: '1.0',
    createSurface: { surfaceId, catalogId: BASIC, components: [TEXT] },
  });
  assert(store.processBatch!([create('a'), create('b')]).ok);
  assertEquals(heard, ['a of a,b', 'b of a,b']);
});

Deno.test('nobody hears about a surface that one batch creates and deletes', () => {
  const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
  const heard: string[] = [];
  store.subscribe((surfaceId) => heard.push(surfaceId));
  const remove = { version: '1.0', deleteSurface: { surfaceId: 's' } };
  assert(store.processBatch!([surface(TEXT), remove]).ok);
  assertEquals([heard, store.listSurfaces()], [[], []]);
});

Deno.test('a batch keeps what a callback writes to the store', () => {
  let count = 0;
  const { store, heard } = openStore({
    onCallRendererFunction: () => assert(store.processMessage(write('/callback', ++count)).ok),
  });
  assert(store.processBatch!([write('/a', 1), CALL, write('/b', 2), CALL, write('/c', 3)]).ok);
  assertEquals(store.getSurface('s')!.dataModel, { a: 1, callback: 2, b: 2, c: 3 });
  assertEquals(heard, [
    's {"a":1}',
    's {"a":1,"callback":1}',
    's {"a":1,"callback":1,"b":2}',
    's {"a":1,"callback":2,"b":2}',
    's {"a":1,"callback":2,"b":2,"c":3}',
  ]);
});

Deno.test('a message that no longer fits after a callback is an error', () => {
  const { store } = openStore({
    onCallRendererFunction: () =>
      assert(store.processMessage({ version: '1.0', deleteSurface: { surfaceId: 's' } }).ok),
  });
  const { ok, errors } = store.processBatch!([write('/a', 1), CALL, write('/b', 2)]);
  assertEquals([ok, errors.length, store.getSurface('s')], [false, 1, undefined]);
});

Deno.test('a listener that changes the surface does not hide the change from the next one', () => {
  const { store } = openStore();
  const seen: unknown[] = [];
  store.subscribe((_, state) => {
    if (!state?.dataModel.b) assert(store.processMessage(write('/b', 1)).ok);
  });
  store.subscribe((_, state) => seen.push(state?.dataModel));
  assert(store.processMessage(write('/a', 1)).ok);
  assertEquals(seen.at(-1), { a: 1, b: 1 });
});

Deno.test('a change inside a listener takes the place of the one that is not announced yet', () => {
  const create = (surfaceId: string) => ({
    version: '1.0',
    createSurface: { surfaceId, catalogId: BASIC },
  });
  const note = (surfaceId: string, value: number) => ({
    version: '1.0',
    updateDataModel: { surfaceId, path: '/n', value },
  });
  const remove = (surfaceId: string) => ({ version: '1.0', deleteSurface: { surfaceId } });
  const cases: readonly (readonly [readonly unknown[], readonly string[]])[] = [
    // The listener deletes a surface that the batch still has to announce.
    [[remove('b')], ['1 b gone', '2 b gone', '2 a {}']],
    // It changes that surface.
    [[note('b', 1)], ['1 b {"n":1}', '2 b {"n":1}', '2 a {}']],
    // It changes the surface that the second listener has not heard about.
    [[note('a', 1)], ['1 a {"n":1}', '2 a {"n":1}', '1 b {}', '2 b {}']],
    // It deletes the surface and creates it again.
    [[remove('b'), create('b')], ['1 b gone', '2 b gone', '1 b {}', '2 b {}', '2 a {}']],
  ];
  for (const [messages, expected] of cases) {
    const store = createA2uiSurfaceStore({ catalogs: CATALOGS });
    const heard: string[] = [];
    let isFirst = true;
    for (const listener of [1, 2]) {
      store.subscribe((surfaceId, state) => {
        heard.push(`${listener} ${surfaceId} ${state ? JSON.stringify(state.dataModel) : 'gone'}`);
        if (!isFirst) return;
        isFirst = false;
        assert(store.processMessages(messages).ok);
      });
    }
    assert(store.processBatch!([create('a'), create('b')]).ok);
    assertEquals(heard, ['1 a {}', ...expected]);
  }
});

Deno.test('a listener that throws leaves the store usable', () => {
  const { store, heard } = openStore();
  const stop = store.subscribe(() => {
    throw new Error('listener');
  });
  let caught: unknown;
  try {
    store.processMessage(write('/a', 1));
  } catch (error) {
    caught = error;
  }
  assert(caught instanceof Error && caught.message === 'listener');
  stop();
  assert(store.processMessage(write('/b', 2)).ok);
  assertEquals(heard, ['s {"a":1}', 's {"a":1,"b":2}']);
});

Deno.test('a batch with thousands of calls takes no deep stack', () => {
  let count = 0;
  const { store } = openStore({ onCallRendererFunction: () => count++ });
  const calls = Array.from({ length: 20_000 }, () => CALL);
  assert(store.processBatch!([write('/a', 1), ...calls, write('/b', 1)]).ok);
  assertEquals([count, store.getSurface('s')!.dataModel], [20_000, { a: 1, b: 1 }]);
});

Deno.test('a snapshot and the values of a message stay as they were', () => {
  const { store } = openStore();
  const value = { list: [1] };
  assert(store.processBatch!([write('/a', value), write('/a/list/1', 2)]).ok);
  const first = store.getSurface('s')!.dataModel;
  assert(store.processBatch!([write('/a/list/0', 9), write('/a/list/2', 3)]).ok);
  assert(store.processMessage(write('/a/list/0', 8)).ok);
  assertEquals(value, { list: [1] });
  assertEquals(first, { a: { list: [1, 2] } });
  assertEquals(store.getSurface('s')!.dataModel, { a: { list: [8, 2, 3] } });
});

Deno.test('an update cannot turn a redacted secret into an ordinary map', () => {
  const handle = { kind: 'redacted-secret', present: true };
  for (const path of ['/key', '/rows/0/apiKey']) {
    const { store } = openStore();
    assert(store.processMessage(write('/rows', [{}])).ok);
    assert(store.processMessage(write(path, handle)).ok);
    for (const [name, value] of [['value', 'hunter2'], ['kind', 'text'], ['present', null]]) {
      assert(!store.processMessage(write(`${path}/${name}`, value)).ok, `${path}/${name}`);
    }
    assert(store.processMessage(write(path, { ...handle, present: false })).ok);
    assert(store.processMessage(write(path, null)).ok);
  }
  const { store } = openStore({ enforceSecretGuard: false });
  assert(store.processMessage(write('/key', handle)).ok);
  assert(store.processMessage(write('/key/value', 'hunter2')).ok);
});

const EXPRESS_BLOCK = '<a2ui>surface("s")\n$/a = 1\nroot = Text("a")</a2ui>';

Deno.test('a stream applies a block to a store without batches as one unit too', () => {
  const inner = createA2uiSurfaceStore({ catalogs: CATALOGS });
  const { processBatch: _, ...store } = inner;
  const stream = openA2uiStream({
    store: store satisfies A2uiSurfaceStore,
    afterRejectedBlock: 'continue',
  });
  stream.feed(EXPRESS_BLOCK);
  const parts = stream.feed(
    '<a2ui>surface("s", update=true)\n$/a = 2\n$/a/b/x = 3\n$/a/b = [1]\n$/a/b/x = 1</a2ui>',
  );
  assertEquals(parts.map(({ type }) => type), ['error']);
  assertEquals(inner.getSurface('s')!.dataModel, { a: 1 });
  stream.feed('<a2ui>surface("s", update=true)\n$/a = 2</a2ui>');
  assertEquals(inner.getSurface('s')!.dataModel, { a: 2 });
});

Deno.test('the time for the updates of a block grows with their number', () => {
  const timeOf = (count: number) => {
    const stream = openA2uiStream();
    stream.feed(EXPRESS_BLOCK);
    const lines = Array.from({ length: count }, (_, id) => `$/key${id} = ${id}`);
    const start = performance.now();
    stream.feed(`<a2ui>surface("s", update=true)\n${lines.join('\n')}</a2ui>`);
    const elapsed = performance.now() - start;
    assertEquals(Object.keys(stream.store.getSurface('s')!.dataModel).length, count + 1);
    return elapsed;
  };
  timeOf(1_000);
  const short = Math.min(...[1, 2, 3].map(() => timeOf(1_000)));
  const long = Math.min(...[1, 2, 3].map(() => timeOf(8_000)));
  assert(long < Math.max(short, 5) * 24, `${short.toFixed(1)} ms, then ${long.toFixed(1)} ms`);
});
