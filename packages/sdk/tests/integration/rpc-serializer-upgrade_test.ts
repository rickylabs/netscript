import { assertEquals, assertThrows } from '@std/assert';
import { RPCJsonSerializer } from '@orpc/client';

Deno.test('RPC native-value decoding preserves the serialized input for repeated consumers', () => {
  const serializer = new RPCJsonSerializer();
  const input = { at: new Date('2026-10-10T20:00:00Z'), count: 42n };
  const { json, meta } = serializer.serializeJson(input);
  const snapshot = structuredClone(json);
  assertEquals(serializer.deserializeJson({ json, meta }), input);
  assertEquals(structuredClone(json), snapshot);
  assertEquals(serializer.deserializeJson({ json, meta }), input);
});

Deno.test('RPC native-value decoding rejects mismatched serialized types', () => {
  const serializer = new RPCJsonSerializer();
  const { meta } = serializer.serializeJson({ count: 42n });
  assertThrows(() => serializer.deserializeJson({ json: { count: {} }, meta }));
});

Deno.test('RPC blob decoding rejects a non-Blob attachment', () => {
  const serializer = new RPCJsonSerializer();
  const { json, meta, maps } = serializer.serializeJson({ file: new Blob(['hello']) });
  assertThrows(() => {
    // @ts-expect-error Deliberately violate the transport attachment contract.
    serializer.deserializeJson({ json, meta, maps, blobs: ['not a blob'] });
  });
});
