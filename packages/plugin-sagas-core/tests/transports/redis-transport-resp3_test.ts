import { assertEquals } from '@std/assert';
import {
  normalizeRedisStreamReadGroupResult,
  type RedisConnectionOptions,
} from '../../src/transports/redis-transport-commands.ts';

Deno.test('normalizeRedisStreamReadGroupResult accepts null, RESP2 arrays, RESP3 objects, and Maps', () => {
  const messages = [['1700000000000-0', ['data', '{"ok":true}']]] as const;

  assertEquals(normalizeRedisStreamReadGroupResult(null), null);
  assertEquals(
    normalizeRedisStreamReadGroupResult([['saga-bus:stream:orders', messages]]),
    [['saga-bus:stream:orders', messages]],
  );
  assertEquals(
    normalizeRedisStreamReadGroupResult({ 'saga-bus:stream:orders': messages }),
    [['saga-bus:stream:orders', messages]],
  );
  assertEquals(
    normalizeRedisStreamReadGroupResult(
      Object.assign(Object.create(null), { 'saga-bus:stream:orders': messages }),
    ),
    [['saga-bus:stream:orders', messages]],
  );
  assertEquals(
    normalizeRedisStreamReadGroupResult(new Map([['saga-bus:stream:orders', messages]])),
    [['saga-bus:stream:orders', messages]],
  );
});

Deno.test('normalizeRedisStreamReadGroupResult rejects malformed shapes and non-plain objects', () => {
  assertEquals(normalizeRedisStreamReadGroupResult('unexpected'), undefined);
  assertEquals(normalizeRedisStreamReadGroupResult(42), undefined);
  assertEquals(normalizeRedisStreamReadGroupResult(new Date()), undefined);
  assertEquals(normalizeRedisStreamReadGroupResult({ bad: 'not-messages' }), undefined);
  assertEquals(
    normalizeRedisStreamReadGroupResult({ bad: [['1-0', [123]]] }),
    undefined,
  );
  assertEquals(
    normalizeRedisStreamReadGroupResult(new Map([[123, []]])),
    undefined,
  );
});

Deno.test('RedisConnectionOptions accepts ACL username and explicit RESP protocol version', () => {
  const options: RedisConnectionOptions = {
    host: '127.0.0.1',
    port: 6379,
    username: 'saga-worker',
    password: 'secret',
    db: 1,
    protocol: 2,
  };
  assertEquals(options.username, 'saga-worker');
  assertEquals(options.protocol, 2);
});
