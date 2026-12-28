import { baseContract, routeMeta } from '@netscript/contracts';
import { createService } from '@netscript/service';
import { type } from '@orpc/contract';
import { implement } from '@orpc/server';
import { assertEquals } from '@std/assert';

const RPC_PATH = '/api/rpc/v1/sessions';
const contract = {
  whoami: baseContract.meta(routeMeta({ method: 'GET' })).output(type<{ user: string }>()),
  rename: baseContract.meta(routeMeta({ method: 'POST' })).output(type<{ user: string }>()),
};

interface RpcRequest {
  readonly method: string;
  readonly cookie: string | null;
  readonly protocol: string | null;
}

function listen(handler: Deno.ServeHandler): Deno.HttpServer<Deno.NetAddr> {
  return Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, handler);
}

function originOf(server: Deno.HttpServer<Deno.NetAddr>): string {
  return `http://127.0.0.1:${server.addr.port}`;
}

async function runDeno(args: readonly string[]): Promise<string> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(output.stdout);
  if (!output.success) throw new Error(new TextDecoder().decode(output.stderr) + stdout);
  return stdout;
}

/** Drive Chromium outside the workspace, so the driver stays out of its dependency graph. */
async function inChromium<T>(scenario: string, args: readonly string[]): Promise<T> {
  const source = `
    import { chromium } from 'npm:playwright-core@1.63.0';
    const [app, api, redirecting] = Deno.args;
    const browser = await chromium.launch({ executablePath: Deno.env.get('CHROMIUM') });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(10_000);
      ${scenario}
    } finally {
      await browser.close();
    }
  `;
  return JSON.parse(await runDeno(['eval', '--no-config', '--no-lock', source, ...args]));
}

Deno.test('Chromium sends the session cookie to a service on another origin only when the client includes it', async () => {
  const bundle = await runDeno([
    'bundle',
    '--platform',
    'browser',
    '--no-check',
    new URL('./fixtures/browser-credentials-client.ts', import.meta.url).href,
  ]);
  const requests: RpcRequest[] = [];
  const redirected: (string | null)[] = [];
  let appOrigin = '';

  const pageServer = listen((request) =>
    new URL(request.url).pathname === '/client.js'
      ? new Response(bundle, { headers: { 'content-type': 'text/javascript' } })
      : new Response('<!doctype html><title>app</title>', {
        headers: { 'content-type': 'text/html' },
      })
  );
  appOrigin = originOf(pageServer);

  const api = implement(contract).$context<{ user: string }>();
  const service = createService(
    api.router({
      whoami: api.whoami.handler(({ context }) => ({ user: context.user })),
      rename: api.rename.handler(({ context }) => ({ user: context.user })),
    }),
    { name: 'sessions' },
  )
    .withCors({ origin: [appOrigin], credentials: true })
    .withContext((context) => ({
      user: context.req.header('cookie')?.match(/session=(\w+)/)?.[1] ?? 'anonymous',
    }))
    .withRPC({ rpcPath: RPC_PATH })
    .build();
  const apiServer = listen((request) => {
    const url = new URL(request.url);
    if (url.pathname === '/sign-in') {
      return new Response('signed in', {
        headers: {
          'set-cookie': `session=${url.searchParams.get('user')}; Path=/; HttpOnly; SameSite=Lax`,
        },
      });
    }
    // Chrome also asks each origin for its favicon.
    if (request.method !== 'OPTIONS' && url.pathname.startsWith(RPC_PATH)) {
      requests.push({
        method: request.method,
        cookie: request.headers.get('cookie'),
        protocol: request.headers.get('x-netscript-rpc-protocol'),
      });
    }
    return service.fetch(request);
  });
  const redirectServer = listen((request) => {
    const url = new URL(request.url);
    const headers = {
      'access-control-allow-origin': appOrigin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': request.headers.get('access-control-request-headers') ?? '',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (url.pathname !== '/target') {
      return new Response(null, { status: 307, headers: { ...headers, location: '/target' } });
    }
    redirected.push(request.headers.get('cookie'));
    return new Response('{}', { headers });
  });

  try {
    const result = await inChromium<Record<string, unknown>>(
      `
      const signIn = async (user) => {
        await page.goto(api + '/sign-in?user=' + user);
        await page.goto(app);
      };
      await signIn('alice');
      const result = await page.evaluate(async ([api, redirecting]) => {
        const { call } = await import('/client.js');
        const answers = {
          includedRead: await call('whoami', api, 'include'),
          includedWrite: await call('rename', api, 'include'),
          byDefault: await call('whoami', api),
          omitted: await call('whoami', api, 'omit'),
        };
        // A fetch that follows the redirect sends the cookie to its target.
        await fetch(redirecting, { credentials: 'include' });
        answers.redirected = await call('whoami', redirecting, 'include');
        return answers;
      }, [api, redirecting]);

      // One page and one query client live through two sessions.
      result.sessions = await page.evaluate(async (api) => {
        const { loadUser } = await import('/client.js');
        const signIn = (user) =>
          fetch(api + '/sign-in?user=' + user, { credentials: 'include', mode: 'no-cors' });
        const first = await loadUser(api, 'user-a');
        await signIn('bob');
        const second = await loadUser(api, 'user-b');
        return [first, second];
      }, api);
      console.log(JSON.stringify(result));
      `,
      [appOrigin, originOf(apiServer), originOf(redirectServer)],
    );

    assertEquals(result, {
      includedRead: 'alice',
      includedWrite: 'alice',
      byDefault: 'anonymous',
      omitted: 'anonymous',
      redirected: 'rejected: TypeError',
      sessions: [
        { cached: null, loaded: { user: 'alice' } },
        { cached: null, loaded: { user: 'bob' } },
      ],
    });
    const protocol = 'orpc-v2';
    assertEquals(requests, [
      { method: 'GET', cookie: 'session=alice', protocol },
      { method: 'POST', cookie: 'session=alice', protocol },
      { method: 'GET', cookie: null, protocol },
      { method: 'GET', cookie: null, protocol },
      { method: 'GET', cookie: 'session=alice', protocol },
      { method: 'GET', cookie: 'session=bob', protocol },
    ]);
    // Only the plain fetch reached the target. The SDK call stopped at the redirect.
    assertEquals(redirected, ['session=alice']);
  } finally {
    await Promise.all([pageServer.shutdown(), apiServer.shutdown(), redirectServer.shutdown()]);
  }
});
