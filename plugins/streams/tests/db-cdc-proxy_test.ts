import { assert, assertEquals, assertFalse, assertRejects } from '@std/assert';
import { defineStreamEndpoint } from '@netscript/contracts/streams';
import {
  createDurableStream,
  defineStreamSchema,
  type StreamProducerPort,
} from '@netscript/plugin-streams-core';
import {
  bindCdcStreamProxy,
  type CdcCommitContract,
  type CdcProjectionContract,
  CdcStreamDeliveryError,
  createCdcStreamPublisher,
} from '@netscript/plugin-streams-core/cdc';
import { defineService } from '@netscript/service';
import { z } from 'zod';
import { startStreamsService } from '../services/src/service.ts';

const ORDERS_PROJECTION: CdcProjectionContract = Object.freeze({
  space: 'orders',
  name: 'live',
  slotName: 'ns_orders_live',
  entityType: 'orders',
  tenantScoped: true,
  fields: Object.freeze(['id', 'tenant_id', 'status']),
});

const ORDERS_STREAM_SCHEMA = defineStreamSchema({
  orders: {
    schema: z.object({
      id: z.string(),
      tenant_id: z.string(),
      status: z.string(),
    }),
    type: 'orders',
    primaryKey: 'id',
  },
});

const ORDERS_ENDPOINT = defineStreamEndpoint({
  id: 'orders.live',
  path: '/streams/orders/{tenantId}',
  params: z.object({ tenantId: z.string().min(1) }),
  clientAuth: 'bearer',
  access: { authentication: 'required' },
});

interface ParsedSseUnit {
  readonly event: string;
  readonly data: string;
}

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (units: readonly ParsedSseUnit[]) => boolean,
  timeoutMs = 8_000,
): Promise<readonly ParsedSseUnit[]> {
  const decoder = new TextDecoder();
  const units: ParsedSseUnit[] = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (predicate(units)) return units;
    const remaining = Math.max(10, deadline - Date.now());
    const next = await Promise.race([
      reader.read(),
      new Promise<{ readonly done: true; readonly value: undefined; readonly timedOut: true }>(
        (resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined, timedOut: true }), remaining),
      ),
    ]);
    if ('timedOut' in next && next.timedOut) break;
    if (next.done) break;
    buffer += decoder.decode(next.value, { stream: true });
    while (true) {
      const sep = buffer.indexOf('\n\n');
      if (sep === -1) break;
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) {
        units.push({ event, data: dataLines.join('\n') });
      }
    }
  }
  return units;
}

async function runEndToEndCdcProxyScenario(tcpConnSse: boolean): Promise<void> {
  const dataDir = await Deno.makeTempDir({ prefix: `ns-cdc-proxy-${tcpConnSse ? 'tcp' : 'rs'}-` });
  const prevStreamsUrl = Deno.env.get('DURABLE_STREAMS_URL');
  const prevDataDir = Deno.env.get('STREAMS_DATA_DIR');
  Deno.env.set('STREAMS_DATA_DIR', dataDir);

  const streamsService = await startStreamsService({
    auth: { public: true, reason: 'Isolated local CDC stream proxy verification fixture' },
    serve: { hostname: '127.0.0.1', port: 0, handleSignals: false },
    ...(tcpConnSse ? { tcpConnSse: { enabled: true, hostname: '127.0.0.1', port: 0 } } : {}),
  });
  const streamsOrigin = `http://127.0.0.1:${streamsService.addr.port}`;
  Deno.env.set('DURABLE_STREAMS_URL', streamsOrigin);

  const producers = new Map<string, StreamProducerPort>();
  const closeEvents: {
    readonly streamPath: string;
    readonly reason: string;
    readonly deliveredUnits: number;
  }[] = [];
  const revocationListeners = new Map<
    string,
    Set<
      (
        signal?: Readonly<{ readonly action?: 'recheck' | 'revoked'; readonly reason?: string }>,
      ) => void
    >
  >();
  const revokedTenants = new Set<string>();

  const mount = bindCdcStreamProxy(ORDERS_ENDPOINT, ORDERS_PROJECTION, {
    baseUrl: streamsOrigin,
    recheckEveryMs: null,
    authorize: ({ params, principal }) => {
      if (!principal) {
        return { allow: false, status: 401, reason: 'missing_principal' };
      }
      const allowedTenant = String(principal.claims.tenantId ?? '');
      if (allowedTenant !== params.tenantId) {
        return { allow: false, status: 403, reason: 'cross_tenant_denied' };
      }
      if (revokedTenants.has(allowedTenant)) {
        return { allow: false, status: 403, reason: 'tenant_revoked' };
      }
      return { allow: true, grant: { tenantId: allowedTenant, sessionId: principal.subject } };
    },
    recheck: ({ grant }) => {
      if (revokedTenants.has(grant.tenantId)) {
        return { allow: false, reason: 'tenant_revoked' };
      }
      return { allow: true };
    },
    resolveStreamKey: ({ grant }) => `tenant:${grant.tenantId}:orders`,
    revocationSource: {
      subscribe(grant, onRevoke) {
        let listeners = revocationListeners.get(grant.tenantId);
        if (!listeners) {
          listeners = new Set();
          revocationListeners.set(grant.tenantId, listeners);
        }
        listeners.add(onRevoke);
        return () => {
          listeners?.delete(onRevoke);
        };
      },
    },
    onClose: (event) => closeEvents.push(event),
  });

  const apiService = await defineService(
    {},
    {
      name: 'orders-cdc-gateway',
      version: '0.0.12',
      port: 0,
      auth: {
        authn: {
          authenticator: {
            authenticate(req) {
              const auth = req.header('authorization') ?? '';
              if (auth === 'Bearer token-t_a') {
                return Promise.resolve({
                  ok: true as const,
                  principal: {
                    subject: 'user-a',
                    scheme: 'bearer' as const,
                    roles: ['member'],
                    scopes: ['orders:read'],
                    claims: { tenantId: 't_a' },
                  },
                });
              }
              if (auth === 'Bearer token-t_b') {
                return Promise.resolve({
                  ok: true as const,
                  principal: {
                    subject: 'user-b',
                    scheme: 'bearer' as const,
                    roles: ['member'],
                    scopes: ['orders:read'],
                    claims: { tenantId: 't_b' },
                  },
                });
              }
              return Promise.resolve({ ok: false as const, reason: 'invalid_token' });
            },
          },
        },
      },
      streamProxies: [mount],
    },
  );

  const apiOrigin = `http://127.0.0.1:${apiService.addr.port}`;

  const publisher = createCdcStreamPublisher({
    projection: ORDERS_PROJECTION,
    async resolveProducer(streamKey, streamPath) {
      let existing = producers.get(streamKey);
      if (!existing) {
        const created = createDurableStream({
          schema: ORDERS_STREAM_SCHEMA,
          streamPath,
          producerId: `cdc-orders-${streamKey}`,
        });
        await created.waitUntilReady({ signal: AbortSignal.timeout(5_000) });
        producers.set(streamKey, created);
        existing = created;
      }
      return existing;
    },
  });

  const sseAbortA = new AbortController();
  const sseAbortB = new AbortController();
  let readerA: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let readerB: ReadableStreamDefaultReader<Uint8Array> | undefined;

  try {
    // 1. Unauthenticated & cross-tenant requests fail closed before upstream connect.
    const unauthRes = await fetch(`${apiOrigin}/streams/orders/t_a?live=sse&offset=-1`);
    assertEquals(unauthRes.status, 401);
    await unauthRes.body?.cancel();

    const crossTenantRes = await fetch(`${apiOrigin}/streams/orders/t_b?live=sse&offset=-1`, {
      headers: { authorization: 'Bearer token-t_a' },
    });
    assertEquals(crossTenantRes.status, 403);
    await crossTenantRes.body?.cancel();

    // 2. Publish initial tenant-scoped commits (with unlisted secret field stripped by publisher).
    const commit1: CdcCommitContract = {
      checkpoint: 'sys1:1:ns_orders_live:0/100',
      changes: [
        {
          space: 'orders',
          eventId: 'sys1:1:ns_orders_live:0/98:0',
          payload: {
            op: 'upsert',
            entityType: 'orders',
            streamKey: 'tenant:t_a:orders',
            pk: 'ord_a1',
            row: { id: 'ord_a1', tenant_id: 't_a', status: 'pending', internal_secret: 'LEAK_NO' },
            oldRow: null,
          },
        },
        {
          space: 'orders',
          eventId: 'sys1:1:ns_orders_live:0/98:1',
          payload: {
            op: 'upsert',
            entityType: 'orders',
            streamKey: 'tenant:t_b:orders',
            pk: 'ord_b1',
            row: { id: 'ord_b1', tenant_id: 't_b', status: 'paid', internal_secret: 'LEAK_B' },
            oldRow: null,
          },
        },
      ],
    };
    const delivery1 = await publisher.deliver(commit1);
    assertEquals(delivery1, { status: 'delivered' });

    // 3. Subscribe authorized tenant A and tenant B SSE streams.
    const resA = await fetch(`${apiOrigin}/streams/orders/t_a?live=sse&offset=-1`, {
      headers: { authorization: 'Bearer token-t_a' },
      signal: sseAbortA.signal,
    });
    assertEquals(resA.status, 200);
    readerA = resA.body!.getReader();

    const resB = await fetch(`${apiOrigin}/streams/orders/t_b?live=sse&offset=-1`, {
      headers: { authorization: 'Bearer token-t_b' },
      signal: sseAbortB.signal,
    });
    assertEquals(resB.status, 200);
    readerB = resB.body!.getReader();

    const initialA = await readSseUntil(
      readerA,
      (units) => units.some((u) => u.data.includes('ord_a1')),
    );
    const bodyA = initialA.map((u) => u.data).join('\n');
    assert(bodyA.includes('ord_a1'), `expected ord_a1 on tenant A stream, got: ${bodyA}`);
    assertFalse(bodyA.includes('ord_b1'), 'tenant B row leaked onto tenant A stream');
    assertFalse(bodyA.includes('LEAK_NO'), 'unlisted secret column leaked onto SSE stream');

    const initialB = await readSseUntil(
      readerB,
      (units) => units.some((u) => u.data.includes('ord_b1')),
    );
    const bodyB = initialB.map((u) => u.data).join('\n');
    assert(bodyB.includes('ord_b1'), `expected ord_b1 on tenant B stream, got: ${bodyB}`);
    assertFalse(bodyB.includes('ord_a1'), 'tenant A row leaked onto tenant B stream');

    // 4. Paired tenant move (retract on old tenant A + upsert on new tenant B in one commit).
    const moveCommit: CdcCommitContract = {
      checkpoint: 'sys1:1:ns_orders_live:0/200',
      changes: [
        {
          space: 'orders',
          eventId: 'sys1:1:ns_orders_live:0/1F0:0',
          payload: {
            op: 'delete',
            entityType: 'orders',
            streamKey: 'tenant:t_a:orders',
            pk: 'ord_a1',
            row: null,
            oldRow: { id: 'ord_a1', tenant_id: 't_a', status: 'pending' },
          },
        },
        {
          space: 'orders',
          eventId: 'sys1:1:ns_orders_live:0/1F0:1',
          payload: {
            op: 'upsert',
            entityType: 'orders',
            streamKey: 'tenant:t_b:orders',
            pk: 'ord_a1',
            row: { id: 'ord_a1', tenant_id: 't_b', status: 'transferred' },
            oldRow: null,
          },
        },
      ],
    };
    assertEquals(await publisher.deliver(moveCommit), { status: 'delivered' });

    const movedA = await readSseUntil(
      readerA,
      (units) => units.some((u) => u.data.includes('"delete"') && u.data.includes('ord_a1')),
    );
    assert(
      movedA.some((u) => u.data.includes('"delete"') && u.data.includes('ord_a1')),
      `expected retract delete on tenant A stream, got: ${JSON.stringify(movedA)}`,
    );

    const movedB = await readSseUntil(
      readerB,
      (units) => units.some((u) => u.data.includes('transferred') && u.data.includes('ord_a1')),
    );
    assert(
      movedB.some((u) => u.data.includes('transferred') && u.data.includes('ord_a1')),
      `expected transferred upsert on tenant B stream, got: ${JSON.stringify(movedB)}`,
    );

    // 5. Mid-stream subscriber revocation cleanly closes tenant A SSE stream.
    revokedTenants.add('t_a');
    for (const listener of revocationListeners.get('t_a') ?? []) {
      listener({ action: 'revoked', reason: 'tenant_revoked' });
    }
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const chunk = await readerA.read();
      if (chunk.done) break;
    }
    await new Promise((r) => setTimeout(r, 30));
    assert(
      closeEvents.some((e) =>
        e.streamPath.includes('tenant%3At_a%3Aorders') && e.reason === 'revoked'
      ),
      `expected revoked close event for tenant A, observed: ${JSON.stringify(closeEvents)}`,
    );
  } finally {
    await readerA?.cancel().catch(() => {});
    await readerB?.cancel().catch(() => {});
    sseAbortA.abort();
    sseAbortB.abort();
    for (const producer of producers.values()) {
      await producer.close().catch(() => {});
    }
    await apiService.stop();
    await streamsService.stop();
    if (prevStreamsUrl === undefined) Deno.env.delete('DURABLE_STREAMS_URL');
    else Deno.env.set('DURABLE_STREAMS_URL', prevStreamsUrl);
    if (prevDataDir === undefined) Deno.env.delete('STREAMS_DATA_DIR');
    else Deno.env.set('STREAMS_DATA_DIR', prevDataDir);
    await Deno.remove(dataDir, { recursive: true }).catch(() => {});
  }
}

Deno.test('bindCdcStreamProxy + createCdcStreamPublisher enforce tenant isolation, move retract+upsert, and revocation over default ReadableStream SSE', async () => {
  await runEndToEndCdcProxyScenario(false);
});

Deno.test('bindCdcStreamProxy + createCdcStreamPublisher interoperate cleanly with upstream startStreamsService({ tcpConnSse: true })', async () => {
  await runEndToEndCdcProxyScenario(true);
});

Deno.test('createCdcStreamPublisher rejects before WAL ack on rejected, cancelled, delivery-unknown, and malformed receipts', async () => {
  const sampleCommit: CdcCommitContract = {
    checkpoint: 'sys1:1:ns_orders_live:0/300',
    changes: [{
      space: 'orders',
      eventId: 'sys1:1:ns_orders_live:0/2F0:0',
      payload: {
        op: 'upsert',
        entityType: 'orders',
        streamKey: 'tenant:t_a:orders',
        pk: 'ord_fail',
        row: { id: 'ord_fail', tenant_id: 't_a', status: 'pending' },
        oldRow: null,
      },
    }],
  };

  for (const status of ['rejected', 'cancelled', 'delivery-unknown'] as const) {
    const pub = createCdcStreamPublisher({
      projection: ORDERS_PROJECTION,
      resolveProducer: () => ({
        upsert: () => ({
          id: 1,
          accepted: true,
          completion: Promise.resolve({ status, attempts: 1 }),
        }),
        delete: () => ({
          id: 1,
          accepted: true,
          completion: Promise.resolve({ status, attempts: 1 }),
        }),
      }),
    });
    const err = await assertRejects(() => pub.deliver(sampleCommit), CdcStreamDeliveryError);
    assertEquals(err.reason, status);
  }

  // accepted: false must reject even if completion claims delivered
  const notAcceptedPub = createCdcStreamPublisher({
    projection: ORDERS_PROJECTION,
    resolveProducer: () => ({
      upsert: () => ({
        id: 1,
        accepted: false,
        completion: Promise.resolve({ status: 'delivered', attempts: 1 }),
      }),
      delete: () => ({
        id: 1,
        accepted: false,
        completion: Promise.resolve({ status: 'delivered', attempts: 1 }),
      }),
    }),
  });
  const notAcceptedErr = await assertRejects(
    () => notAcceptedPub.deliver(sampleCommit),
    CdcStreamDeliveryError,
  );
  assertEquals(notAcceptedErr.reason, 'rejected');

  // Unreachable live DurableStreamProducer fails closed before WAL ack.
  const prevUrl = Deno.env.get('DURABLE_STREAMS_URL');
  Deno.env.set('DURABLE_STREAMS_URL', 'http://127.0.0.1:1');
  const deadProducer = createDurableStream({
    schema: ORDERS_STREAM_SCHEMA,
    streamPath: '/ns_orders_live/tenant%3At_dead%3Aorders',
    producerId: 'cdc-dead-producer',
    reconnectPolicy: { maxAttempts: 1, initialDelayMs: 5, maxDelayMs: 10 },
  });
  try {
    const liveFailPub = createCdcStreamPublisher({
      projection: ORDERS_PROJECTION,
      resolveProducer: () => deadProducer,
    });
    const liveErr = await assertRejects(
      () => liveFailPub.deliver(sampleCommit),
      CdcStreamDeliveryError,
    );
    assert(
      liveErr.reason === 'rejected' || liveErr.reason === 'cancelled' ||
        liveErr.reason === 'delivery-unknown',
      `unexpected failure reason: ${liveErr.reason}`,
    );
  } finally {
    await deadProducer.close().catch(() => {});
    if (prevUrl === undefined) Deno.env.delete('DURABLE_STREAMS_URL');
    else Deno.env.set('DURABLE_STREAMS_URL', prevUrl);
  }
});
