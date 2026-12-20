import { assert, assertEquals, assertMatch } from '@std/assert';
import { renderAnalytics } from './rendered-analytics.ts';

interface Page {
  referrer?: string;
  globalPrivacyControl?: boolean;
  doNotTrack?: string;
  prerendering?: boolean;
  /** The page has no https, so the browser hides `crypto.randomUUID`. */
  insecure?: boolean;
}

/** Cookies and storage that nobody may touch. */
function forbidden(name: string) {
  const refuse = (): never => {
    throw new Error(`The script uses ${name}.`);
  };
  return new Proxy({}, { get: refuse, set: refuse });
}

/** Run the script in a page that only has what the script needs. */
function open(script: string, { insecure, prerendering, referrer = '', ...browser }: Page = {}) {
  const address = new URL('https://acme.example/pricing?utm_source=news');
  const sent: { url: string; init: RequestInit; event: Record<string, unknown> }[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const listen = (name: string, listener: () => void) => (listeners[name] ??= []).push(listener);
  const go = (path: string) => address.href = new URL(path, address).href;
  const page: Record<string, unknown> = {};
  const globals = {
    globalThis: page,
    document: Object.defineProperty(
      {
        currentScript: {
          src: 'https://app.example/collect.js',
          getAttribute: (name: string) => name === 'data-site' ? 'site_key' : null,
        },
        referrer,
        prerendering,
        addEventListener: listen,
      },
      'cookie',
      { get: () => assert(false), set: () => assert(false) },
    ) as { prerendering?: boolean },
    navigator: browser,
    location: address,
    history: {
      pushState: (_state: unknown, _title: string, path: string) => go(path),
      replaceState: (_state: unknown, _title: string, path: string) => go(path),
    },
    localStorage: forbidden('localStorage'),
    sessionStorage: forbidden('sessionStorage'),
    crypto: insecure
      ? { getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(bytes) }
      : crypto,
    addEventListener: listen,
    fetch(url: string, init: RequestInit) {
      sent.push({ url, init, event: JSON.parse(String(init.body)) });
      return Promise.reject(new Error('The network is down.'));
    },
  };
  new Function(...Object.keys(globals), script)(...Object.values(globals));
  return {
    sent,
    globals,
    go,
    fire: (name: string) => listeners[name]?.forEach((listener) => listener()),
    track: (...parts: unknown[]) =>
      (page.analytics as { track(...parts: unknown[]): void }).track(...parts),
  };
}

Deno.test('the script counts views and own events of a website', async (t) => {
  await using analytics = await renderAnalytics();
  const script = await Deno.readTextFile(`${analytics.root}/apps/web/static/collect.js`);
  const { CollectInputSchema } = await analytics.load<{
    CollectInputSchema: { parse(value: unknown): unknown };
  }>(
    'contracts/versions/v1/analytics.contract.ts',
  );

  await t.step('every page counts once, and only the first one says where it came from', () => {
    const page = open(script, { referrer: 'https://search.example/find' });
    page.globals.history.pushState({}, '', '/pricing#faq');
    page.globals.history.pushState({}, '', '/docs');
    page.globals.history.replaceState({}, '', '/docs/start');
    page.go('/pricing');
    page.fire('popstate');
    assertEquals(page.sent.map(({ event }) => [event.url, event.referrer]), [
      ['https://acme.example/pricing?utm_source=news', 'https://search.example'],
      ['https://acme.example/docs', undefined],
      ['https://acme.example/docs/start', undefined],
      ['https://acme.example/pricing', undefined],
    ]);
    const { url, init } = page.sent[0]!;
    assertEquals([url, init.keepalive, init.credentials], [
      'https://app.example/api/collect',
      true,
      'omit',
    ]);
  });

  await t.step('a long or private address counts, and only its campaign is sent', () => {
    const page = open(script, { referrer: `https://mail.example/inbox?id=${'7'.repeat(3000)}` });
    page.globals.history.pushState(
      {},
      '',
      `/docs?utm_source=Spring+Sale&token=${'x'.repeat(3000)}`,
    );
    page.globals.history.pushState(
      {},
      '',
      `/${'y'.repeat(3000)}?utm_source=${'\u6f22'.repeat(300)}`,
    );
    assertEquals(page.sent.slice(0, 2).map(({ event }) => [event.url, event.referrer]), [
      ['https://acme.example/pricing?utm_source=news', 'https://mail.example'],
      ['https://acme.example/docs?utm_source=Spring+Sale', undefined],
    ]);
    assertEquals(page.sent.length, 3);
    for (const { event } of page.sent) CollectInputSchema.parse(event);
  });

  await t.step('the service accepts whatever a page hands to track', () => {
    const page = open(script, { insecure: true });
    page.track(' Sign up ', {
      plan: 'team',
      seats: 5,
      empty: '',
      none: null,
      long: 'x'.repeat(300),
    });
    page.track('y'.repeat(100), Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, i])));
    page.track('download');
    page.track('');
    assertEquals(page.sent.length, 4);
    for (const { event } of page.sent) {
      CollectInputSchema.parse(event);
      assertMatch(String(event.id), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
    }
    const { name, properties } = page.sent[1]!.event;
    assertEquals([name, properties], ['Sign up', {
      plan: 'team',
      seats: '5',
      long: 'x'.repeat(200),
    }]);
  });

  await t.step('a visitor who does not want to be counted sends nothing', () => {
    for (const wish of [{ globalPrivacyControl: true }, { doNotTrack: '1' }]) {
      const page = open(script, wish);
      page.globals.history.pushState({}, '', '/docs');
      page.track('sign_up');
      assertEquals(page.sent, []);
    }
  });

  await t.step('a page that the browser loads in advance counts when somebody opens it', () => {
    const page = open(script, { prerendering: true });
    page.globals.history.replaceState({}, '', '/docs');
    page.track('ready');
    assertEquals(page.sent, []);
    page.globals.document.prerendering = false;
    page.fire('prerenderingchange');
    page.fire('popstate');
    assertEquals(page.sent.map(({ event }) => [event.url, event.name]), [
      ['https://acme.example/docs', undefined],
      ['https://acme.example/docs', 'ready'],
    ]);
  });

  await t.step('the script stays under 1.5 KB', async () => {
    const zipped = new Blob([script]).stream().pipeThrough(new CompressionStream('gzip'));
    const { byteLength } = await new Response(zipped).arrayBuffer();
    assert(byteLength < 1536, `${byteLength} bytes`);
  });
});
