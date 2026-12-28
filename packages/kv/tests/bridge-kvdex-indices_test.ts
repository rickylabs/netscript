/**
 * Indexed kvdex v4 conformance over {@linkcode WatchableKvBridge} and key-codec
 * invariants for colon-bearing strings, mixed key-part types, ordering, and
 * v3-to-v4 re-indexing.
 *
 * Covers both `MemoryKvAdapter` and `RedisKvAdapter` (when
 * `NETSCRIPT_TEST_REDIS_URL` is configured).
 *
 * @module
 */

import { assert, assertEquals } from '@std/assert';
import { collection, kvdex, model } from '@olli/kvdex';
import {
  decodeKvdexBridgeKey,
  decodeKvdexKeyPart,
  encodeKvdexBridgeKey,
  encodeKvdexKeyPart,
} from '../adapters/_kvdex-key-codec.ts';
import {
  type DenoKvKeyPart,
  type DenoKvStrictKey,
  WatchableKvBridge,
} from '../adapters/denokv-bridge.ts';
import { keyToRedisKey, redisKeyToKey } from '../adapters/redis/serialization.ts';
import { MemoryKvAdapter, type WatchableKv } from '../mod.ts';
import { RedisKvAdapter } from '../redis.ts';

const redisUrl = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');

interface BridgeBackend {
  readonly name: string;
  readonly ignore?: boolean;
  readonly make: () => WatchableKv;
}

const backends: readonly BridgeBackend[] = [
  { name: 'memory', make: () => new MemoryKvAdapter() },
  {
    name: 'Redis',
    ignore: !redisUrl,
    make: () =>
      new RedisKvAdapter({ url: redisUrl, namespace: `kvdex-idx-${crypto.randomUUID()}` }),
  },
];

// ---------------------------------------------------------------------------
// Key-part codec unit tests
// ---------------------------------------------------------------------------

Deno.test('kvdex key codec — round-trips every DenoKvKeyPart type losslessly through Redis serialization', () => {
  const parts: readonly DenoKvKeyPart[] = [
    new Uint8Array([]),
    new Uint8Array([0, 1, 2, 255]),
    '',
    'team',
    'team:red',
    'team:blue',
    'urn:tenant:1:sub',
    'https://example.com:8443/path?a=1&b=*',
    '123',
    '0',
    '~b7465616d',
    '__index_secondary__',
    '*?[a]\\',
    'héllo 🌍\0end',
    -(2n ** 256n),
    -(2n ** 64n),
    -1000n,
    -16n,
    -15n,
    -2n,
    -1n,
    0n,
    1n,
    9n,
    10n,
    15n,
    16n,
    1000n,
    2n ** 64n,
    2n ** 256n,
    -Infinity,
    -100,
    -1.5,
    -0,
    0,
    0.5,
    2,
    10,
    100,
    Infinity,
    NaN,
    false,
    true,
  ];

  for (const part of parts) {
    const encoded = encodeKvdexKeyPart(part);
    assert(!encoded.includes(':'), `encoded part must not contain ':' for ${String(part)}`);
    const fullKey: DenoKvStrictKey = [
      '__kvdex__',
      'items',
      '__index_secondary__',
      'field',
      part,
      'doc:1',
    ];
    const encodedKey = encodeKvdexBridgeKey(fullKey);
    const viaRedis = redisKeyToKey(keyToRedisKey(encodedKey, 'ns'), 'ns');
    const decodedKey = decodeKvdexBridgeKey(viaRedis);
    assertEquals(decodedKey.length, fullKey.length);
    assertEquals(decodedKey[0], '__kvdex__');
    assertEquals(decodedKey[1], 'items');
    assertEquals(decodedKey[2], '__index_secondary__');
    assertEquals(decodedKey[3], 'field');
    assertEquals(decodedKey[5], 'doc:1');
    if (typeof part === 'number' && Number.isNaN(part)) {
      assert(typeof decodedKey[4] === 'number' && Number.isNaN(decodedKey[4]));
    } else if (typeof part === 'number' && Object.is(part, -0)) {
      assert(typeof decodedKey[4] === 'number' && Object.is(decodedKey[4], -0));
    } else {
      assertEquals(decodedKey[4], part);
    }
    assertEquals(
      typeof part === 'number' && Number.isNaN(part)
        ? Number.isNaN(decodeKvdexKeyPart(encoded) as number)
        : decodeKvdexKeyPart(encoded),
      typeof part === 'number' && Number.isNaN(part) ? true : part,
    );
  }
});

Deno.test('kvdex key codec — preserves exact Deno KV cross-type and numeric sort order', async () => {
  const parts: readonly DenoKvKeyPart[] = [
    new Uint8Array([0]),
    new Uint8Array([1, 2]),
    new Uint8Array([255]),
    '',
    'a',
    'team',
    'team:blue',
    'team:red',
    'z',
    -(2n ** 128n),
    -1000n,
    -16n,
    -1n,
    0n,
    1n,
    16n,
    1000n,
    2n ** 128n,
    -Infinity,
    -100,
    -1.5,
    -0,
    0,
    0.5,
    2,
    10,
    100,
    Infinity,
    NaN,
    false,
    true,
  ];

  const native = await Deno.openKv(':memory:');
  try {
    for (let i = 0; i < parts.length; i++) {
      await native.set(['order', parts[i], i], i);
    }
    const nativeOrder: number[] = [];
    for await (const entry of native.list<number>({ prefix: ['order'] })) {
      nativeOrder.push(entry.value);
    }

    const encodedOrder = parts
      .map((part, index) => ({ index, encoded: encodeKvdexKeyPart(part) }))
      .sort((a, b) => (a.encoded < b.encoded ? -1 : a.encoded > b.encoded ? 1 : a.index - b.index))
      .map((item) => item.index);

    assertEquals(encodedOrder, nativeOrder);
  } finally {
    native.close();
  }
});

Deno.test('kvdex key codec — leaves non-index and __id__ keys untouched', () => {
  const untouched: readonly DenoKvStrictKey[] = [
    ['users', '1'],
    ['bridge-list', 'a'],
    ['__kvdex__', 'items', '__id__', 'doc1'],
    ['__kvdex__', 'items', '__index_primary__'],
    ['__kvdex__', 'items', '__index_secondary__'],
  ];
  for (const key of untouched) {
    assertEquals(encodeKvdexBridgeKey(key), key);
    assertEquals(decodeKvdexBridgeKey(key), key);
  }
});

// ---------------------------------------------------------------------------
// Indexed kvdex v4 collections over WatchableKvBridge (Memory + Redis/Garnet)
// ---------------------------------------------------------------------------

for (const backend of backends) {
  Deno.test({
    name:
      `WatchableKvBridge + kvdex (${backend.name}) — isolates colon-bearing secondary and primary index values`,
    ignore: backend.ignore,
    async fn() {
      const store = backend.make();
      const bridge = new WatchableKvBridge(store);
      const db = kvdex({
        kv: bridge,
        schema: {
          items: collection({
            model: model<{ slug: string; tag: string; label: string }>(),
            indices: {
              slug: 'primary',
              tag: 'secondary',
            },
          }),
        },
      });
      try {
        const a = await db.items.add({ slug: 'urn:tenant:1', tag: 'team', label: 'a' });
        const b = await db.items.add({ slug: 'urn:tenant:1:sub', tag: 'team:red', label: 'b' });
        const c = await db.items.add({ slug: 'urn:tenant:2', tag: 'team:blue', label: 'c' });
        const d = await db.items.add({ slug: '', tag: '', label: 'empty' });
        const e = await db.items.add({ slug: '42', tag: '123', label: 'numeric-string' });
        const f = await db.items.add({
          slug: '__index_secondary__',
          tag: '__index_secondary__',
          label: 'marker-value',
        });
        assert(a.ok && b.ok && c.ok && d.ok && e.ok && f.ok);

        // Secondary index isolation: querying "team" must not leak "team:red" or "team:blue".
        const teamDocs = await db.items.getManyBy('tag', 'team');
        assertEquals(teamDocs.result.map((doc) => doc.id), [a.id]);
        assertEquals(teamDocs.result.map((doc) => doc.value.label), ['a']);
        assertEquals(await db.items.countBy('tag', 'team'), 1);

        const redDocs = await db.items.getManyBy('tag', 'team:red');
        assertEquals(redDocs.result.map((doc) => doc.id), [b.id]);
        assertEquals(await db.items.countBy('tag', 'team:red'), 1);

        const emptyDocs = await db.items.getManyBy('tag', '');
        assertEquals(emptyDocs.result.map((doc) => doc.id), [d.id]);

        const numericDocs = await db.items.getManyBy('tag', '123');
        assertEquals(numericDocs.result.map((doc) => doc.id), [e.id]);

        const markerDocs = await db.items.getManyBy('tag', '__index_secondary__');
        assertEquals(markerDocs.result.map((doc) => doc.id), [f.id]);

        // Primary index lookup and uniqueness with colon-bearing, empty, and numeric strings.
        assertEquals((await db.items.findBy('slug', 'urn:tenant:1'))?.id, a.id);
        assertEquals((await db.items.findBy('slug', 'urn:tenant:1:sub'))?.id, b.id);
        assertEquals((await db.items.findBy('slug', ''))?.id, d.id);
        assertEquals((await db.items.findBy('slug', '42'))?.id, e.id);
        assertEquals((await db.items.findBy('slug', '__index_secondary__'))?.id, f.id);

        const dup = await db.items.add({
          slug: 'urn:tenant:1',
          tag: 'other',
          label: 'dup',
        });
        assertEquals(dup.ok, false);

        // Secondary index updates and deletes only affect matching documents.
        const updated = await db.items.updateManyBy('tag', 'team', { label: 'a-updated' });
        assertEquals(updated.result.length, 1);
        assert(updated.result[0]?.ok);
        assertEquals((await db.items.find(a.id))?.value.label, 'a-updated');
        assertEquals((await db.items.find(b.id))?.value.label, 'b');

        await db.items.deleteManyBy('tag', 'team:red');
        assertEquals(await db.items.find(b.id), null);
        assertEquals((await db.items.find(a.id))?.value.label, 'a-updated');
        assertEquals((await db.items.find(c.id))?.value.label, 'c');

        const deletedPrimary = await db.items.deleteBy('slug', 'urn:tenant:2');
        assert(deletedPrimary.ok);
        assertEquals(await db.items.find(c.id), null);
      } finally {
        await bridge.close();
      }
    },
  });

  Deno.test({
    name:
      `WatchableKvBridge + kvdex (${backend.name}) — preserves numeric/bigint/boolean/bytes secondary indices and ordering`,
    ignore: backend.ignore,
    async fn() {
      const store = backend.make();
      const bridge = new WatchableKvBridge(store);
      const db = kvdex({
        kv: bridge,
        schema: {
          org: {
            metrics: collection({
              model: model<{
                score: number;
                seq: bigint;
                active: boolean;
                tag: Uint8Array;
              }>(),
              indices: {
                score: 'secondary',
                seq: 'secondary',
                active: 'secondary',
                tag: 'secondary',
              },
            }),
          },
        },
      });
      try {
        await db.org.metrics.add({
          score: 10,
          seq: 100n,
          active: true,
          tag: new Uint8Array([2, 0]),
        });
        await db.org.metrics.add({
          score: -5,
          seq: -10n,
          active: false,
          tag: new Uint8Array([1, 0]),
        });
        await db.org.metrics.add({
          score: 2,
          seq: 5n,
          active: true,
          tag: new Uint8Array([1, 5]),
        });

        const byScore = await db.org.metrics.getManyByOrder('score');
        assertEquals(byScore.result.map((doc) => doc.value.score), [-5, 2, 10]);

        const byScoreDesc = await db.org.metrics.getManyByOrder('score', { reverse: true });
        assertEquals(byScoreDesc.result.map((doc) => doc.value.score), [10, 2, -5]);

        const bySeq = await db.org.metrics.getManyByOrder('seq');
        assertEquals(bySeq.result.map((doc) => doc.value.seq), [-10n, 5n, 100n]);

        const actives = await db.org.metrics.getManyBy('active', true);
        assertEquals(actives.result.length, 2);

        const byBytes = await db.org.metrics.getManyBy('tag', new Uint8Array([1, 5]));
        assertEquals(byBytes.result.length, 1);
        assertEquals(byBytes.result[0]?.value.score, 2);
      } finally {
        await bridge.close();
      }
    },
  });
}

Deno.test('kvdex v4 re-index procedure clears stale v3 index entries and restores lookups', async () => {
  const native = await Deno.openKv(':memory:');
  try {
    const db = kvdex({
      kv: native,
      schema: {
        users: collection({
          model: model<{ name: string; age: number }>(),
          indices: {
            name: 'primary',
            age: 'secondary',
          },
        }),
      },
    });

    const alice = await db.users.add({ name: 'Alice', age: 30 });
    const bob = await db.users.add({ name: 'Bob', age: 30 });
    assert(alice.ok && bob.ok);

    // Simulate pre-upgrade v3 state: replace v4 index keys with v3-style encoded-byte keys.
    for (
      const prefix of [['__kvdex__', 'users', '__index_primary__'], [
        '__kvdex__',
        'users',
        '__index_secondary__',
      ]]
    ) {
      for await (const entry of native.list({ prefix })) {
        await native.delete(entry.key);
      }
    }
    await native.set(
      ['__kvdex__', 'users', '__index_primary__', 'name', new Uint8Array([1, 2, 3])],
      { __id__: alice.id, __value__: { name: 'Alice', age: 30 } },
    );
    await native.set(
      ['__kvdex__', 'users', '__index_secondary__', 'age', new Uint8Array([4, 5]), alice.id],
      { name: 'Alice', age: 30 },
    );

    // Before re-indexing, v4 lookups cannot see the stale v3 entries.
    assertEquals(await db.users.findBy('name', 'Alice'), null);
    assertEquals(await db.users.countBy('age', 30), 0);

    // Step 1: delete old primary & secondary index keys.
    for (
      const prefix of [['__kvdex__', 'users', '__index_primary__'], [
        '__kvdex__',
        'users',
        '__index_secondary__',
      ]]
    ) {
      for await (const entry of native.list({ prefix })) {
        await native.delete(entry.key);
      }
    }
    // Step 2: rebuild v4 indexes from stored __id__ documents.
    await db.users.updateMany({});

    assertEquals((await db.users.findBy('name', 'Alice'))?.id, alice.id);
    assertEquals((await db.users.findBy('name', 'Bob'))?.id, bob.id);
    assertEquals(await db.users.countBy('age', 30), 2);
    const ordered = await db.users.getManyByOrder('age');
    assertEquals(ordered.result.length, 2);
  } finally {
    native.close();
  }
});
