import { assert, assertEquals } from '@std/assert';
import { renderCollectScript } from './rendered-analytics.ts';

interface ContractModule {
  CollectInputSchema: {
    parse(value: unknown): unknown;
  };
}

interface CapturedRequest {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

interface FakeEnvironmentOptions {
  readonly href?: string;
  readonly referrer?: string;
  readonly globalPrivacyControl?: boolean | string;
  readonly doNotTrack?: string;
  readonly failFetch?: 'reject' | 'throw';
  readonly scriptSrc?: string;
}

function runScriptInFakeWindow(scriptSource: string, options: FakeEnvironmentOptions = {}) {
  const requests: CapturedRequest[] = [];
  let storageAccesses = 0;
  let cookieAccesses = 0;
  const listeners = new Map<string, Array<() => void>>();

  const locationState = new URL(options.href ?? 'https://acme.example/pricing?utm_source=news');
  const location = {
    get href() {
      return locationState.href;
    },
    get pathname() {
      return locationState.pathname;
    },
  };

  const history = {
    pushState(_state: unknown, _title: string, url?: string | URL | null) {
      if (url !== undefined && url !== null) {
        const next = new URL(String(url), locationState.href);
        locationState.href = next.href;
      }
    },
  };

  const forbidStorage = new Proxy(
    {},
    {
      get() {
        storageAccesses += 1;
        throw new Error('Storage access is forbidden');
      },
      set() {
        storageAccesses += 1;
        throw new Error('Storage access is forbidden');
      },
    },
  );

  const document: Record<string, unknown> = {
    currentScript: {
      src: options.scriptSrc ?? 'https://app.example/collect.js',
      getAttribute(name: string) {
        return name === 'data-site' ? 'site_acme_public' : null;
      },
    },
    referrer: options.referrer ?? 'https://search.example/results?q=analytics',
    visibilityState: 'visible',
  };
  Object.defineProperty(document, 'cookie', {
    get() {
      cookieAccesses += 1;
      throw new Error('Cookie access is forbidden');
    },
    set() {
      cookieAccesses += 1;
      throw new Error('Cookie access is forbidden');
    },
  });

  const navigator = {
    language: 'en-US',
    globalPrivacyControl: options.globalPrivacyControl,
    doNotTrack: options.doNotTrack,
  };

  const windowObj: Record<string, unknown> = {
    location,
    history,
    crypto,
    localStorage: forbidStorage,
    sessionStorage: forbidStorage,
    addEventListener(event: string, fn: () => void) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    fetch(url: string, init?: RequestInit) {
      requests.push({ url, init });
      if (options.failFetch === 'throw') throw new Error('Network unavailable');
      if (options.failFetch === 'reject') {
        return Promise.reject(new Error('Network timeout'));
      }
      return Promise.resolve(new Response(JSON.stringify({ accepted: 1 }), { status: 200 }));
    },
  };

  const runner = new Function(
    'window',
    'document',
    'navigator',
    scriptSource,
  );
  runner(windowObj, document, navigator);

  const analytics = windowObj.analytics as {
    track(name: string, props?: Record<string, unknown>): void;
  };
  return {
    requests,
    history,
    analytics,
    get storageAccesses() {
      return storageAccesses;
    },
    get cookieAccesses() {
      return cookieAccesses;
    },
    triggerPopstate(nextUrl: string) {
      locationState.href = new URL(nextUrl, locationState.href).href;
      for (const fn of listeners.get('popstate') ?? []) fn();
    },
  };
}

Deno.test('collect.js is under 1.5 KB gzipped', async () => {
  await using rendered = await renderCollectScript();
  const source = await rendered.readText('apps/web/static/collect.js');
  const bytes = new TextEncoder().encode(source);
  const compressed = new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer(),
  );
  assert(
    compressed.byteLength < 1536,
    `Expected collect.js gzip size < 1536 bytes, got ${compressed.byteLength}`,
  );
});

Deno.test('collect.js sends first view, pushState navigation, own events and passes CollectInputSchema without cookies or storage', async () => {
  await using rendered = await renderCollectScript();
  const source = await rendered.readText('apps/web/static/collect.js');
  const { CollectInputSchema } = await rendered.load<ContractModule>(
    'contracts/versions/v1/analytics.contract.ts',
  );

  const env = runScriptInFakeWindow(source);
  assertEquals(env.requests.length, 1);
  assertEquals(env.requests[0]!.url, 'https://app.example/api/analytics/collect');
  assertEquals(env.requests[0]!.init?.keepalive, true);
  assertEquals(env.requests[0]!.init?.credentials, 'omit');

  // Same-path pushState (hash change) does not duplicate page view; new path sends page view.
  env.history.pushState({}, '', '/pricing#faq');
  assertEquals(env.requests.length, 1);
  env.history.pushState({}, '', '/docs');
  assertEquals(env.requests.length, 2);

  // Own event with properties.
  env.analytics.track('sign_up', { plan: 'team', seats: 5 });
  assertEquals(env.requests.length, 3);

  // Every request body produced by the script validates against the contract schema.
  for (const request of env.requests) {
    const parsed = CollectInputSchema.parse(JSON.parse(String(request.init?.body)));
    assert(parsed);
  }

  const customPayload = JSON.parse(String(env.requests[2]!.init?.body));
  assertEquals(customPayload.events[0].name, 'sign_up');
  assertEquals(customPayload.events[0].properties, { plan: 'team', seats: '5' });
  assertEquals(env.cookieAccesses, 0);
  assertEquals(env.storageAccesses, 0);
});

Deno.test('collect.js respects Global Privacy Control and Do Not Track', async () => {
  await using rendered = await renderCollectScript();
  const source = await rendered.readText('apps/web/static/collect.js');

  for (const privacy of [{ globalPrivacyControl: true }, { doNotTrack: '1' }]) {
    const env = runScriptInFakeWindow(source, privacy);
    env.history.pushState({}, '', '/features');
    env.analytics.track('sign_up', { plan: 'team' });
    assertEquals(env.requests.length, 0);
    assertEquals(env.cookieAccesses, 0);
    assertEquals(env.storageAccesses, 0);
  }
});

Deno.test('collect.js swallows failed fetches without throwing into the host page', async () => {
  await using rendered = await renderCollectScript();
  const source = await rendered.readText('apps/web/static/collect.js');

  const rejecting = runScriptInFakeWindow(source, { failFetch: 'reject' });
  rejecting.analytics.track('contact');
  assertEquals(rejecting.requests.length, 2);

  const throwing = runScriptInFakeWindow(source, { failFetch: 'throw' });
  throwing.analytics.track('contact');
  assertEquals(throwing.requests.length, 2);
});
