/** Who may read the live event stream, and what leaves the service through it. */
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { stub } from '@std/testing/mock';
import { KvSagaEventFeed } from '@netscript/plugin-sagas-core/adapters';
import { getKv } from '@netscript/kv';
import {
  createStaticCredentialAuthenticator,
  type ServiceAuthPolicy,
} from '@netscript/service/auth';
import {
  type SagaStreamAuthorizerPort,
  type SagaStreamAuthzRequest,
  startSagasService,
} from '../../services/mod.ts';
import {
  bounded,
  Connection,
  postPublish,
  type SagaApi,
  withMemoryKv,
  withSagaApi,
} from './saga-http-fixture.ts';

const SUBSCRIBE = '/api/v1/sagas/subscribe';
const accepting = { publish: () => Promise.resolve() };
const TRACEPARENT = `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`;
const INTERNAL_NOTE = 'internal-note';

/** Tokens of two tenants, as the service's own authentication policy. */
const tenants: ServiceAuthPolicy = {
  authn: {
    authenticator: createStaticCredentialAuthenticator({
      credentials: {
        'reader-a': { subject: 'user:a', claims: { tenant: 'a' } },
        'reader-b': { subject: 'user:b', claims: { tenant: 'b' } },
        'reader-none': { subject: 'user:none' },
      },
    }),
  },
};
const as = (token: string) => ({ authorization: `Bearer ${token}` });

/** Payload of the event about to be sent, when it is an object. */
function payloadOf(event: { readonly data?: Readonly<Record<string, unknown>> }) {
  const payload = event.data?.payload;
  return typeof payload === 'object' && payload !== null
    ? payload as Readonly<Record<string, unknown>>
    : {};
}

/** Only events of the caller's tenant, without the internal note and the headers. */
const tenantAuthorizer: SagaStreamAuthorizerPort = {
  authorize({ principal, event }) {
    const tenant = principal?.claims.tenant;
    if (typeof tenant !== 'string') return { allow: false, reason: 'no-tenant' };
    if (event === undefined) return { allow: true };
    const { note: _note, ...payload } = payloadOf(event);
    if (payload.tenant !== tenant) return { allow: false, reason: 'other-tenant' };
    return {
      allow: true,
      event: { ...event, data: { messageType: event.data?.messageType, payload } },
    };
  },
};

async function publishPayment(api: SagaApi, tenant: string, token?: string): Promise<void> {
  const { status } = await postPublish(api, {
    type: 'payment.requested',
    payload: { tenant, note: INTERNAL_NOTE },
    correlationId: `payment-${tenant}`,
  }, { traceparent: TRACEPARENT, ...(token === undefined ? {} : as(token)) });
  assertEquals(status, 200);
}

for (
  const [name, auth, token] of [
    ['a public service', undefined, undefined],
    ['a guarded service', tenants, 'reader-a'],
  ] as const
) {
  Deno.test(`${name} without a hook streams event metadata, no payload and no headers`, () =>
    withMemoryKv(() =>
      withSagaApi({ sagaRuntime: accepting }, async (api) => {
        const connection = await Connection.open(api, undefined, '', token ? as(token) : {});
        try {
          assertEquals((await bounded(connection.next())).event.type, 'heartbeat');
          await publishPayment(api, 'a', token);
          const { event } = await bounded(connection.message());
          assertEquals(event.type, 'saga:message_received');
          assertEquals(event.correlationId, 'payment-a');
          assertEquals(event.data, {
            messageType: 'payment.requested',
            correlationId: 'payment-a',
          });

          // Fields another writer put into the journal stay inside as well.
          await new KvSagaEventFeed(await getKv()).append({
            type: 'saga:completed',
            timestamp: new Date().toISOString(),
            sagaName: 'payments',
            data: { summary: INTERNAL_NOTE },
          });
          const foreign = await bounded(connection.message());
          assertEquals(foreign.event.sagaName, 'payments');
          assertEquals(JSON.stringify(foreign.event).includes(INTERNAL_NOTE), false);
        } finally {
          await connection.close();
        }
      }, auth)
    ));
}

Deno.test('the hook reads the principal, withholds events and changes their data', () =>
  withMemoryKv(() =>
    withSagaApi({ sagaRuntime: accepting, streamAuthorizer: tenantAuthorizer }, async (api) => {
      const a = await Connection.open(api, undefined, '', as('reader-a'));
      const b = await Connection.open(api, undefined, '', as('reader-b'));
      let resumed: Connection | undefined;
      try {
        await bounded(a.next());
        await bounded(b.next());
        await publishPayment(api, 'a', 'reader-a');
        await publishPayment(api, 'b', 'reader-a');
        const expected = (tenant: string) => ({
          messageType: 'payment.requested',
          payload: { tenant },
        });
        const first = await bounded(a.message());
        assertEquals(first.event.data, expected('a'));
        // The first event was withheld from tenant b, so the next one arrives alone.
        const second = await bounded(b.message());
        assertEquals(second.event.data, expected('b'));

        // A resumed subscription passes the same hook: tenant b cannot replay the event of a.
        const epoch = second.id?.split(':')[0];
        resumed = await Connection.open(api, `${epoch}:0`, '', as('reader-b'));
        await bounded(resumed.next());
        const replayed = await bounded(resumed.message());
        assertEquals(replayed.id, second.id);
        assertEquals(replayed.event.data, expected('b'));
      } finally {
        await a.close();
        await b.close();
        await resumed?.close();
      }
    }, tenants)
  ));

Deno.test('allow without an event sends metadata only', () =>
  withMemoryKv(() =>
    withSagaApi({
      sagaRuntime: accepting,
      streamAuthorizer: { authorize: () => ({ allow: true }) },
    }, async (api) => {
      const connection = await Connection.open(api);
      try {
        await bounded(connection.next());
        await publishPayment(api, 'a');
        const { event } = await bounded(connection.message());
        assertEquals(event.data, { messageType: 'payment.requested', correlationId: 'payment-a' });
      } finally {
        await connection.close();
      }
    })
  ));

Deno.test('a refused subscription answers 403 with a principal and 401 without one', () =>
  withMemoryKv(async () => {
    let events = 0;
    const requested: (string | undefined)[] = [];
    const streamAuthorizer: SagaStreamAuthorizerPort = {
      authorize({ sagaName, event }) {
        if (event !== undefined) events++;
        else requested.push(sagaName);
        return { allow: false, reason: 'no-tenant' };
      },
    };
    const context = { sagaRuntime: accepting, streamAuthorizer };
    const refused = async (api: SagaApi, headers: Readonly<Record<string, string>>) => {
      const response = await api.request(`${SUBSCRIBE}?sagaName=payments`, { headers });
      if (response.status === 200) {
        await response.body?.cancel();
        return { status: 200 };
      }
      const body = await response.json();
      return { status: response.status, code: body.code, data: body.data };
    };
    await withSagaApi(context, async (api) => {
      assertEquals(await refused(api, as('reader-none')), {
        status: 403,
        code: 'FORBIDDEN',
        data: { reason: 'no-tenant' },
      });
    }, tenants);
    await withSagaApi(context, async (api) => {
      assertEquals(await refused(api, {}), {
        status: 401,
        code: 'UNAUTHORIZED',
        data: { reason: 'no-tenant' },
      });
    });
    assertEquals(events, 0);
    assertEquals(requested, ['payments', 'payments']);
  }));

Deno.test('a hook that throws opens no stream and ends an open one without sending the event', () =>
  withMemoryKv(async () => {
    const lines: string[] = [];
    using _errors = stub(console, 'error', (...line) => {
      lines.push(line.map(String).join(' '));
    });
    let failing: 'subscription' | 'event' = 'subscription';
    await withSagaApi({
      sagaRuntime: accepting,
      streamAuthorizer: {
        authorize({ event }) {
          if ((event === undefined) === (failing === 'subscription')) {
            throw new Error('policy store is down');
          }
          return event === undefined ? { allow: true } : { allow: true, event };
        },
      },
    }, async (api) => {
      const closed = await api.request(SUBSCRIBE);
      if (closed.status === 200) await closed.body?.cancel();
      assertEquals(closed.status, 503);
      const body = await closed.text();
      assertStringIncludes(body, 'unavailable');
      assertEquals(body.includes('policy store'), false);

      failing = 'event';
      const connection = await Connection.open(api);
      try {
        await bounded(connection.next());
        await publishPayment(api, 'a');
        const frame = await bounded(connection.raw());
        assertEquals(frame.eventName, 'error');
        assertEquals(frame.id, undefined);
        const text = JSON.stringify(frame.data);
        assertStringIncludes(text, 'SERVICE_UNAVAILABLE');
        assertEquals(text.includes(INTERNAL_NOTE) || text.includes('policy store'), false);
      } finally {
        await connection.close();
      }
    });
    assertEquals(lines.filter((line) => line.includes('policy store is down')).length, 2);
    assertEquals(lines.some((line) => line.includes(INTERNAL_NOTE)), false);
  }));

Deno.test('an answer that is no decision counts as a hook that throws', () =>
  withMemoryKv(async () => {
    const lines: string[] = [];
    using _errors = stub(console, 'error', (...line) => {
      lines.push(line.map(String).join(' '));
    });
    const answers: readonly unknown[] = [
      undefined,
      null,
      true,
      {},
      { allow: 'yes' },
      { allow: false },
      { allow: true, event: INTERNAL_NOTE },
      { allow: true, event: { type: 'unknown', timestamp: 'now', data: { INTERNAL_NOTE } } },
    ];
    let opens = false;
    let answer: unknown;
    const streamAuthorizer = {
      authorize: ({ event }: SagaStreamAuthzRequest) =>
        opens && event === undefined ? { allow: true } : answer,
    } as SagaStreamAuthorizerPort;
    await withSagaApi({ sagaRuntime: accepting, streamAuthorizer }, async (api) => {
      for (answer of answers) {
        opens = false;
        const refused = await api.request(SUBSCRIBE);
        if (refused.status === 200) await refused.body?.cancel();
        assertEquals(refused.status, 503, Deno.inspect(answer));
        assertEquals((await refused.json()).data, { reason: 'unavailable' });

        opens = true;
        const connection = await Connection.open(api);
        try {
          await bounded(connection.next());
          await publishPayment(api, 'a');
          const frame = await bounded(connection.raw());
          assertEquals(frame.eventName, 'error', Deno.inspect(answer));
          const text = JSON.stringify(frame.data);
          assertStringIncludes(text, 'SERVICE_UNAVAILABLE', Deno.inspect(answer));
          assertEquals(text.includes(INTERNAL_NOTE), false);
        } finally {
          await connection.close();
        }
      }
    });
    assertEquals(
      lines.filter((line) => line.includes('returned no valid decision')).length,
      answers.length * 2,
    );
    assertEquals(lines.some((line) => line.includes(INTERNAL_NOTE)), false);
  }));

Deno.test('the subscriber gets the event that was checked, also when the answer changes', () =>
  withMemoryKv(async () => {
    let reads = 0;
    const streamAuthorizer: SagaStreamAuthorizerPort = {
      authorize: ({ event }) =>
        event === undefined ? { allow: true } : {
          allow: true,
          get event() {
            return { ...event, data: { note: ++reads === 1 ? 'checked' : INTERNAL_NOTE } };
          },
        },
    };
    await withSagaApi({ sagaRuntime: accepting, streamAuthorizer }, async (api) => {
      const connection = await Connection.open(api);
      try {
        await bounded(connection.next());
        await publishPayment(api, 'a');
        const { event } = await bounded(connection.message());
        assertEquals(event.data, { note: 'checked' });
      } finally {
        await connection.close();
      }
    });
    assertEquals(reads, 1);
  }));

Deno.test('startSagasService rejects a malformed hook before it loads the runtime', async () => {
  // The runtime reads the environment while it loads, and this process may not.
  const child = new Deno.Command(Deno.execPath(), {
    args: ['run', '--no-check', '--cached-only', '--no-prompt', '--allow-read', '-'],
    cwd: fromFileUrl(new URL('../../', import.meta.url)),
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'null',
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(`
    const { startSagasService } = await import(${
    JSON.stringify(import.meta.resolve('../../services/mod.ts'))
  });
    const auth = { public: true, reason: 'Isolated sagas API fixture' };
    const failure = await startSagasService({}, { auth, streamAuthorizer: {} }).catch((e) => e);
    console.log(String(failure));
  `));
  await writer.close();
  const { stdout } = await child.output();
  assertEquals(
    new TextDecoder().decode(stdout).trim(),
    'TypeError: streamAuthorizer requires an authorize(request) method.',
  );
});

Deno.test('startSagasService passes the hook to its listener and rejects a malformed one', () =>
  withMemoryKv(async () => {
    const directory = await Deno.makeTempDir();
    const context = {
      env: {
        PORT: '0',
        NETSCRIPT_SAGA_STORE: 'kv',
        NETSCRIPT_SAGA_PROJECTION: 'kv',
        NETSCRIPT_PROJECT_ROOT: directory,
      },
      db: { getClient: () => Promise.reject(new Error('Unexpected database access')) },
      contracts: undefined,
      kv: undefined,
      logger: undefined,
    };
    const previous = Deno.env.get('NETSCRIPT_SAGA_KV_PATH');
    Deno.env.set('NETSCRIPT_SAGA_KV_PATH', `${directory}/sagas.sqlite`);
    try {
      await assertRejects(
        () =>
          startSagasService(context, {
            auth: tenants,
            streamAuthorizer: { authorise: () => ({ allow: true }) } as never,
          }),
        TypeError,
        'streamAuthorizer',
      );
      const service = await startSagasService(context, {
        auth: tenants,
        streamAuthorizer: tenantAuthorizer,
        serve: { hostname: '127.0.0.1', port: 0, handleSignals: false },
      });
      try {
        const base = `http://127.0.0.1:${service.addr.port}`;
        const api: SagaApi = { request: (path, init) => fetch(base + path, init) };
        const refused = await api.request(SUBSCRIBE, { headers: as('reader-none') });
        await refused.body?.cancel();
        assertEquals(refused.status, 403);
        const connection = await Connection.open(api, undefined, '', as('reader-a'));
        try {
          await bounded(connection.next());
          await new KvSagaEventFeed(await getKv()).append({
            type: 'saga:message_received',
            timestamp: new Date().toISOString(),
            data: {
              messageType: 'payment.requested',
              payload: { tenant: 'a', note: INTERNAL_NOTE },
              headers: { traceparent: TRACEPARENT },
            },
          });
          assertEquals((await bounded(connection.message())).event.data, {
            messageType: 'payment.requested',
            payload: { tenant: 'a' },
          });
        } finally {
          await connection.close();
        }
      } finally {
        await service.stop();
      }
    } finally {
      if (previous === undefined) Deno.env.delete('NETSCRIPT_SAGA_KV_PATH');
      else Deno.env.set('NETSCRIPT_SAGA_KV_PATH', previous);
      await Deno.remove(directory, { recursive: true });
    }
  }));
