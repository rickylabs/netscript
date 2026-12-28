/** Shared HTTP and SSE fixtures for the sagas API tests. */
import { assert, assertEquals } from '@std/assert';
import { closeKv, getKv } from '@netscript/kv';
import { createPluginService } from '@netscript/plugin/service';
import { type SagaSSEEvent, SagaSSEEventSchema } from '@netscript/plugin-sagas-core/contracts/v1';
import type { ServiceAuthPolicy } from '@netscript/service/auth';
import { router } from '../../services/src/router.ts';
import type {
  SagaServiceContext,
  SagaServiceDatabaseClient,
} from '../../services/src/routers/v1-types.ts';

/** Database projection without rows. */
export const emptyDatabase: SagaServiceDatabaseClient = {
  sagaInstance: {
    findFirst: () => Promise.resolve(null),
    findMany: () => Promise.resolve([]),
    count: () => Promise.resolve(0),
  },
  sagaExecutionHistory: {
    findMany: () => Promise.resolve([]),
    count: () => Promise.resolve(0),
  },
};

/** Request boundary shared by an in-process app and a real listener. */
export type SagaApi = Readonly<{
  request(path: string, init?: RequestInit): Response | Promise<Response>;
}>;

/** One decoded SSE frame with a contract event. */
export type Frame = { readonly id?: string; readonly event: SagaSSEEvent };
type RawFrame = { readonly id?: string; readonly eventName?: string; readonly data: unknown };

/** One SSE client of `/api/v1/sagas/subscribe`. */
export class Connection {
  private buffer = '';
  private readonly decoder = new TextDecoder();
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private constructor(response: Response, private readonly lifetime: AbortController) {
    assert(response.body);
    this.reader = response.body.getReader();
  }

  static async open(
    app: SagaApi,
    lastEventId?: string,
    query = '',
    headers: Readonly<Record<string, string>> = {},
  ): Promise<Connection> {
    const lifetime = new AbortController();
    const response = await app.request(`/api/v1/sagas/subscribe${query}`, {
      signal: lifetime.signal,
      headers: {
        ...headers,
        ...(lastEventId === undefined ? {} : { 'Last-Event-ID': lastEventId }),
      },
    });
    assertEquals(response.status, 200);
    return new Connection(response, lifetime);
  }

  async raw(): Promise<RawFrame> {
    for (;;) {
      const end = this.buffer.indexOf('\n\n');
      if (end >= 0) {
        const text = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 2);
        const fields = text.split('\n');
        const data = fields.filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6)).join('\n');
        if (!data) continue;
        const decoded: unknown = JSON.parse(data);
        return {
          id: fields.find((line) => line.startsWith('id: '))?.slice(4),
          eventName: fields.find((line) => line.startsWith('event: '))?.slice(7),
          data: decoded,
        };
      }
      const chunk = await this.reader.read();
      assertEquals(chunk.done, false, 'SSE ended before the expected event.');
      this.buffer += this.decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n');
    }
  }

  async next(): Promise<Frame> {
    const frame = await this.raw();
    assert(frame.eventName !== 'error', JSON.stringify(frame.data));
    return { id: frame.id, event: SagaSSEEventSchema.parse(frame.data) };
  }

  async message(): Promise<Frame> {
    for (;;) {
      const frame = await this.next();
      if (frame.event.type !== 'heartbeat') return frame;
    }
  }

  async close(): Promise<void> {
    this.lifetime.abort();
    await this.reader.cancel().catch(() => undefined);
  }
}

/** Fail a stream wait after five seconds instead of hanging the suite. */
export async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('Expected retained SSE event did not arrive.')),
          5_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Poll a condition for at most five seconds. */
export async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Condition did not become true within 5000ms.');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** Run with the process KV bound to an isolated in-memory database. */
export async function withMemoryKv(run: () => Promise<void>): Promise<void> {
  await getKv({ provider: 'deno-kv', path: ':memory:', skipServiceDiscovery: true });
  try {
    await run();
  } finally {
    await closeKv();
  }
}

/** Request context of the fixture; every runtime and publisher of the plugin fits `sagaRuntime`. */
export type SagaApiContext =
  & Omit<SagaServiceContext, 'db' | 'sagaRuntime'>
  & Readonly<{ sagaRuntime: { publish(message: never, options?: never): Promise<unknown> } }>;

/** Serve the sagas router on a real loopback listener. */
export async function withSagaApi(
  context: SagaApiContext,
  run: (api: SagaApi) => Promise<void>,
  auth: ServiceAuthPolicy = { public: true, reason: 'Isolated sagas API fixture' },
): Promise<void> {
  const server = await createPluginService(router, {
    auth,
    name: 'sagas-http-fixture',
    context: () => ({ db: emptyDatabase, ...context }),
  }).serve({ hostname: '127.0.0.1', port: 0, handleSignals: false });
  try {
    const base = `http://127.0.0.1:${server.addr.port}`;
    await run({ request: (path, init) => fetch(base + path, init) });
  } finally {
    await server.stop();
  }
}

/** Publish one message through `POST /api/v1/sagas/publish`. */
export async function postPublish(
  api: SagaApi,
  body: Readonly<Record<string, unknown>>,
  headers: Readonly<Record<string, string>> = {},
): Promise<Readonly<{ status: number; body: unknown }>> {
  const response = await api.request('/api/v1/sagas/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
