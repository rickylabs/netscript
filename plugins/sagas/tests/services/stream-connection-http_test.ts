/** How long one subscription lasts, and where it resumes. */
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { stub } from '@std/testing/mock';
import { KvSagaEventFeed } from '@netscript/plugin-sagas-core/adapters';
import { getKv } from '@netscript/kv';
import {
  createStaticCredentialAuthenticator,
  type ServiceAuthPolicy,
} from '@netscript/service/auth';
import type { SagaStreamAuthorizerPort } from '../../services/mod.ts';
import { bounded, Connection, withMemoryKv, withSagaApi } from './saga-http-fixture.ts';

const SUBSCRIBE = '/api/v1/sagas/subscribe';
const accepting = { publish: () => Promise.resolve() };

/** Put one event of a saga into the journal, as another API instance would. */
async function append(sagaName: string): Promise<string> {
  const { id } = await new KvSagaEventFeed(await getKv()).append({
    type: 'saga:started',
    timestamp: new Date().toISOString(),
    sagaName,
  });
  return id;
}

/** Only the events of `orders`; every other event is withheld. */
const onlyOrders: SagaStreamAuthorizerPort = {
  authorize: ({ event }) =>
    event === undefined || event.sagaName === 'orders'
      ? { allow: true }
      : { allow: false, reason: 'other-saga' },
};

Deno.test('a hook without an answer ends at the deadline, before and after the stream opens', () =>
  withMemoryKv(async () => {
    const lines: string[] = [];
    using _errors = stub(console, 'error', (...line) => {
      lines.push(line.map(String).join(' '));
    });
    const signals: (AbortSignal | undefined)[] = [];
    let opens = false;
    await withSagaApi({
      sagaRuntime: accepting,
      streamDecisionTimeoutMs: 50,
      streamAuthorizer: {
        authorize({ event, signal }) {
          if (opens && event === undefined) return { allow: true };
          signals.push(signal);
          return new Promise(() => {});
        },
      },
    }, async (api) => {
      const refused = await bounded(Promise.resolve(api.request(SUBSCRIBE)));
      assertEquals(refused.status, 503);
      const body = await refused.json();
      assertEquals([body.code, body.data], ['SERVICE_UNAVAILABLE', { reason: 'unavailable' }]);

      opens = true;
      const connection = await Connection.open(api);
      try {
        await bounded(connection.next());
        await append('orders');
        const frame = await bounded(connection.raw());
        assertEquals([frame.eventName, frame.id], ['error', undefined]);
        assertStringIncludes(JSON.stringify(frame.data), 'SERVICE_UNAVAILABLE');
      } finally {
        await connection.close();
      }
    });
    assertEquals(signals.map((signal) => signal?.reason?.name), ['TimeoutError', 'TimeoutError']);
    assertEquals(lines.filter((line) => line.includes('No decision within 50ms')).length, 2);
  }));

Deno.test('the signal of the hook ends with the connection of the subscriber', () =>
  withMemoryKv(async () => {
    using _errors = stub(console, 'error');
    const asked = Promise.withResolvers<AbortSignal | undefined>();
    await withSagaApi({
      sagaRuntime: accepting,
      streamAuthorizer: {
        authorize({ event, signal }) {
          if (event === undefined) return { allow: true };
          asked.resolve(signal);
          return new Promise(() => {});
        },
      },
    }, async (api) => {
      const connection = await Connection.open(api);
      try {
        await bounded(connection.next());
        await append('orders');
        const signal = await bounded(asked.promise);
        assert(signal);
        assertEquals(signal.aborted, false);
        const ended = new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        );
        await connection.close();
        await bounded(ended);
        assert(signal.reason?.name !== 'TimeoutError');
      } finally {
        await connection.close();
      }
    });
  }));

for (const hook of [undefined, onlyOrders]) {
  const name = hook ? 'a stream with a hook' : 'the default stream';
  Deno.test(`${name} ends with 401 when the principal expires`, () =>
    withMemoryKv(async () => {
      let now = Date.now();
      using _clock = stub(Date, 'now', () => now);
      const expiring: ServiceAuthPolicy = {
        authn: {
          authenticator: createStaticCredentialAuthenticator({
            credentials: {
              'reader-a': { subject: 'user:a', claims: { exp: Math.floor(now / 1000) + 60 } },
            },
          }),
        },
      };
      await withSagaApi({ sagaRuntime: accepting, streamAuthorizer: hook }, async (api) => {
        const headers = { authorization: 'Bearer reader-a' };
        const connection = await Connection.open(api, undefined, '', headers);
        try {
          await bounded(connection.next());
          const sent = await append('orders');
          assertEquals((await bounded(connection.message())).id, sent);

          now += 60_000;
          await append('orders');
          const frame = await bounded(connection.raw());
          assertEquals([frame.eventName, frame.id], ['error', undefined]);
          assertEquals(frame.data, {
            defined: true,
            code: 'UNAUTHORIZED',
            message: 'Authentication required',
            data: { reason: 'expired-token' },
          });
        } finally {
          await connection.close();
        }
      }, expiring);
    }));
}

Deno.test('a principal that expires while the hook decides gets neither a stream nor the event', () =>
  withMemoryKv(async () => {
    let now = Date.now();
    using _clock = stub(Date, 'now', () => now);
    const exp = Math.floor(now / 1000) + 60;
    const policy: ServiceAuthPolicy = {
      authn: {
        authenticator: createStaticCredentialAuthenticator({
          credentials: { 'reader-a': { subject: 'user:a', claims: { exp } } },
        }),
      },
    };
    let expiresIn: 'opening' | 'event' = 'opening';
    const streamAuthorizer: SagaStreamAuthorizerPort = {
      authorize({ event }) {
        if ((event === undefined) === (expiresIn === 'opening')) now += 60_000;
        return event === undefined ? { allow: true } : { allow: true, event };
      },
    };
    await withSagaApi({ sagaRuntime: accepting, streamAuthorizer }, async (api) => {
      const headers = { authorization: 'Bearer reader-a' };
      const refused = await bounded(Promise.resolve(api.request(SUBSCRIBE, { headers })));
      if (refused.status === 200) await refused.body?.cancel();
      assertEquals(refused.status, 401);
      assertEquals((await refused.json()).data, { reason: 'expired-token' });

      now -= 60_000;
      expiresIn = 'event';
      const connection = await Connection.open(api, undefined, '', headers);
      try {
        await bounded(connection.next());
        await append('orders');
        const frame = await bounded(connection.raw());
        assertEquals([frame.eventName, frame.id], ['error', undefined]);
        assertStringIncludes(JSON.stringify(frame.data), 'expired-token');
      } finally {
        await connection.close();
      }
    }, policy);
  }));

Deno.test('the first heartbeat of a live subscription is a position to resume from', () =>
  withMemoryKv(() =>
    withSagaApi({ sagaRuntime: accepting, streamAuthorizer: onlyOrders }, async (api) => {
      const head = await append('orders');
      const connection = await Connection.open(api);
      let resumed: Connection | undefined;
      try {
        const first = await bounded(connection.next());
        assertEquals([first.event.type, first.id], ['heartbeat', head]);
        await append('payments');
        await connection.close();

        // The event arrives while the subscriber is away, before it ever received one.
        const missed = await append('orders');
        resumed = await Connection.open(api, first.id);
        const replay = await bounded(resumed.next());
        assertEquals([replay.event.type, replay.id], ['heartbeat', undefined]);
        assertEquals((await bounded(resumed.message())).id, missed);
      } finally {
        await connection.close();
        await resumed?.close();
      }
    })
  ));

for (
  const [name, hook, query] of [
    ['the hook withholds', onlyOrders, ''],
    ['sagaName filters', undefined, '?sagaName=orders'],
  ] as const
) {
  Deno.test(`a heartbeat moves the cursor after 64 events that ${name}`, () =>
    withMemoryKv(() =>
      withSagaApi({ sagaRuntime: accepting, streamAuthorizer: hook }, async (api) => {
        const connection = await Connection.open(api, undefined, query);
        let resumed: Connection | undefined;
        try {
          await bounded(connection.next());
          let cursor: string | undefined;
          for (let round = 0; round < 5; round++) {
            let withheld: string | undefined;
            for (let index = 0; index < 64; index++) withheld = await append('payments');
            const frame = await bounded(connection.next());
            assertEquals([frame.event.type, frame.id], ['heartbeat', withheld]);
            assertEquals(frame.event.data, undefined);
            cursor = frame.id;
          }
          await connection.close();

          // After 320 withheld events the subscriber still resumes without a gap.
          resumed = await Connection.open(api, cursor, query);
          await bounded(resumed.next());
          const next = await append('orders');
          assertEquals((await bounded(resumed.message())).id, next);
        } finally {
          await connection.close();
          await resumed?.close();
        }
      })
    ));
}
