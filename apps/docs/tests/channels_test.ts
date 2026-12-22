import { assertEquals } from '@std/assert';
import { enhanceChannels, rewriteChannelUrl } from '../client/channels.ts';
import { minifyCss } from '../tasks/styles.ts';

Deno.test('rewriteChannelUrl preserves paths, queries, hashes, and handles root-only routes', () => {
  assertEquals(
    rewriteChannelUrl(
      '/netscript/next/web-layer/builders/',
      '?tab=ts',
      '#chain',
      '/netscript/next/',
      '/netscript/',
    ),
    '/netscript/web-layer/builders/?tab=ts#chain',
  );
  assertEquals(
    rewriteChannelUrl(
      '/netscript/next/explore/',
      '?node=sdk',
      '',
      '/netscript/next/',
      '/netscript/',
      true,
    ),
    '/netscript/',
  );
  assertEquals(
    rewriteChannelUrl(
      '/netscript/next/preview/web-layer/builders/',
      '?tab=ts',
      '#chain',
      '/netscript/next/preview/',
      '/netscript/',
    ),
    '/netscript/web-layer/builders/?tab=ts#chain',
  );
  assertEquals(
    rewriteChannelUrl(
      '/other-site/page/',
      '',
      '',
      '/netscript/next/',
      '/netscript/',
    ),
    null,
  );
});

Deno.test('enhanceChannels rewrites hrefs, lazily hydrates versions, hides missing channels, and closes on Escape/focusout', async () => {
  type Listener = (ev: Record<string, unknown>) => void;
  class FakeEl {
    attrs = new Map<string, string>();
    dataset: Record<string, string> = {};
    listeners = new Map<string, Listener[]>();
    textContent = '';
    open = false;
    focused = false;
    rootOnly = false;
    constructor(attrs: Record<string, string> = {}) {
      for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    }
    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null;
    }
    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v);
    }
    removeAttribute(k: string): void {
      this.attrs.delete(k);
    }
    closest(sel: string): FakeEl | null {
      return sel === '[data-channel-root-only]' && this.rootOnly ? this : null;
    }
    addEventListener(type: string, fn: Listener): void {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    }
    emit(type: string, ev: Record<string, unknown> = {}): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
    focus(): void {
      this.focused = true;
    }
    contains(node: unknown): boolean {
      return node === this || node === summary || node === stableLink;
    }
  }

  const label = new FakeEl();
  const summary = new FakeEl();
  const switcher = new FakeEl();
  switcher.dataset = {
    mountPath: '/netscript/next/preview/',
    versionsUrl: '/netscript/versions.json',
    currentChannel: 'canary',
  };
  Object.assign(switcher, {
    querySelector: (sel: string) => (sel === '[data-current-version-label]' ? label : summary),
  });

  const stableLink = new FakeEl({
    'data-channel-link': 'stable',
    'data-channel-mount': '/netscript/',
    href: 'https://rickylabs.github.io/netscript/',
  });
  const canaryLink = new FakeEl({
    'data-channel-link': 'canary',
    'data-channel-mount': '/netscript/canary/',
    href: 'https://rickylabs.github.io/netscript/canary/',
  });
  const nextLink = new FakeEl({
    'data-channel-link': 'next',
    'data-channel-mount': '/netscript/next/',
    href: 'https://rickylabs.github.io/netscript/next/',
  });
  const rootOnlyLink = new FakeEl({
    'data-channel-link': 'stable',
    'data-channel-mount': '/netscript/',
    href: 'https://rickylabs.github.io/netscript/',
  });
  rootOnlyLink.rootOnly = true;
  const rootOnlyCurrentLink = new FakeEl({
    'data-channel-link': 'canary',
    'data-channel-mount': '/netscript/canary/',
    href: 'https://rickylabs.github.io/netscript/canary/',
  });
  rootOnlyCurrentLink.rootOnly = true;

  const stableBadge = new FakeEl({ 'data-channel-version': 'stable' });
  const canaryBadge = new FakeEl({ 'data-channel-version': 'canary' });
  const mobileBtn = new FakeEl();
  const docListeners = new Map<string, Listener[]>();

  const fakeDoc = {
    querySelector: (sel: string) =>
      sel === '[data-version-switcher]'
        ? switcher
        : sel === '.docs-mobile > details > summary'
        ? mobileBtn
        : null,
    querySelectorAll: (sel: string) => {
      if (sel.includes('data-channel-mount')) {
        return [stableLink, canaryLink, nextLink, rootOnlyLink, rootOnlyCurrentLink];
      }
      if (sel === 'a[data-channel-link]') return [stableLink, canaryLink, nextLink];
      if (sel === '[data-channel-version]') return [stableBadge, canaryBadge];
      return [];
    },
    addEventListener: (type: string, fn: Listener) => {
      docListeners.set(type, [...(docListeners.get(type) ?? []), fn]);
    },
  } as unknown as Document;

  let fetchedUrls: string[] = [];
  const fakeFetch: typeof fetch = (input) => {
    fetchedUrls = [...fetchedUrls, String(input)];
    return Promise.resolve(
      new Response(
        JSON.stringify({
          schemaVersion: 1,
          channels: [
            { id: 'stable', version: 'v0.0.12' },
            { id: 'canary', version: 'v0.0.13-canary.2' },
          ],
        }),
        { status: 200 },
      ),
    );
  };

  const fakeLoc = {
    pathname: '/netscript/next/preview/web-layer/builders/',
    search: '?x=1',
    hash: '#api',
  };
  enhanceChannels(fakeDoc, fakeLoc, fakeFetch);

  // Path + query + hash preserved, root-only stays at mount root, and no fetch before interaction.
  assertEquals(stableLink.getAttribute('href'), '/netscript/web-layer/builders/?x=1#api');
  assertEquals(canaryLink.getAttribute('href'), '/netscript/canary/web-layer/builders/?x=1#api');
  assertEquals(rootOnlyLink.getAttribute('href'), '/netscript/');
  assertEquals(
    rootOnlyCurrentLink.getAttribute('href'),
    '/netscript/canary/web-layer/builders/?x=1#api',
  );
  assertEquals(fetchedUrls, []);

  // Opening the switcher refreshes post-load #hash changes, fetches versions.json once, hides missing `next`, and updates badges.
  fakeLoc.hash = '#handlers';
  switcher.open = true;
  switcher.emit('toggle');
  await new Promise((r) => setTimeout(r, 0));
  assertEquals(stableLink.getAttribute('href'), '/netscript/web-layer/builders/?x=1#handlers');
  assertEquals(fetchedUrls, ['/netscript/versions.json']);
  assertEquals(nextLink.getAttribute('hidden'), '');
  assertEquals(stableLink.getAttribute('hidden'), null);
  assertEquals(stableBadge.textContent, 'v0.0.12');
  assertEquals(canaryBadge.textContent, 'v0.0.13-canary.2');
  assertEquals(label.textContent, 'v0.0.13-canary.2');
  assertEquals(summary.getAttribute('aria-label'), 'Documentation version v0.0.13-canary.2');

  // Escape closes and returns focus to summary.
  let prevented = false;
  switcher.emit('keydown', { key: 'Escape', preventDefault: () => (prevented = true) });
  assertEquals(prevented, true);
  assertEquals(switcher.open, false);
  assertEquals(summary.focused, true);

  // Focus staying inside the switcher keeps it open; focus leaving or clicking outside closes it.
  switcher.open = true;
  switcher.emit('focusout', { relatedTarget: stableLink });
  assertEquals(switcher.open, true);
  switcher.emit('focusout', { relatedTarget: {} });
  assertEquals(switcher.open, false);
  switcher.open = true;
  for (const fn of docListeners.get('click') ?? []) fn({ target: {} });
  assertEquals(switcher.open, false);

  // Mobile menu button click also refreshes hash changes without duplicate fetch.
  fakeLoc.hash = '#partials';
  mobileBtn.emit('click');
  assertEquals(stableLink.getAttribute('href'), '/netscript/web-layer/builders/?x=1#partials');
  assertEquals(fetchedUrls, ['/netscript/versions.json']);
});

Deno.test('minifyCss preserves quoted CSS string literals, calc expressions, and descendant selectors', () => {
  const input = `
    /* comment */
    .load [data-part=rule]:after { content: 'p99 limit, 100 ms'; }
    .docs-tools :is(span, kbd) { max-height: calc(100dvh - 56px); }
  `;
  const out = minifyCss(input);
  assertEquals(
    out,
    `.load [data-part=rule]:after{content:'p99 limit, 100 ms'}.docs-tools :is(span,kbd){max-height:calc(100dvh - 56px)}`,
  );
});
