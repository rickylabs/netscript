import { assertEquals, assertThrows } from '@std/assert';
import {
  installPartialNavigationCoordinatorForPlatform as install,
  type NavigationPlatform,
} from './coordinator.ts';
import type { RouteChange } from './types.ts';

function fixture(native = true) {
  const location = new URL('https://example.test/section/');
  const history = { state: null as unknown, pushState() {}, replaceState() {} };
  const navigation = new EventTarget();
  const view = new EventTarget();
  let attached = false;
  const clicks: string[] = [];
  const document = Object.assign(new EventTarget(), {
    defaultView: view,
    body: {
      append() {
        attached = true;
      },
    },
    createElement(name: string) {
      assertEquals(name, 'a');
      return {
        href: '',
        setAttribute(key: string, value: string) {
          assertEquals([key, value], ['f-client-nav', 'true']);
        },
        click() {
          assertEquals(attached, true);
          clicks.push(this.href);
        },
        remove() {
          attached = false;
        },
      };
    },
  });
  const platform: NavigationPlatform = {
    document: document as unknown as Document,
    history,
    location,
    navigation: native ? navigation as Navigation : undefined,
  };
  function commit(navigationType: string | null, path: string, state: unknown = null) {
    location.href = new URL(path, location.href).href;
    history.state = state;
    navigation.dispatchEvent(Object.assign(new Event('currententrychange'), { navigationType }));
    if (navigationType === 'traverse') view.dispatchEvent(new Event('popstate'));
  }
  function load() {
    const { promise, resolve } = Promise.withResolvers<void>();
    document.dispatchEvent(
      new CustomEvent('fresh:partial-load', { detail: { finished: promise } }),
    );
    return resolve;
  }
  return { platform, clicks, attached: () => attached, commit, load, history };
}

Deno.test('public navigation entrypoint imports without browser globals or global mutation', async () => {
  const fetchBefore = globalThis.fetch;
  const module = await import('./mod.ts');
  assertEquals(typeof module.installPartialNavigationCoordinator, 'function');
  assertEquals(typeof module.KeyedPartial, 'function');
  assertThrows(module.installPartialNavigationCoordinator, TypeError, 'browser document');
  assertEquals(globalThis.fetch, fetchBefore);
});

Deno.test('observe committed entries once without intercepting fetch or history', async () => {
  const { platform, history, commit } = fixture();
  const original = [globalThis.fetch, history.pushState, history.replaceState];
  const handle = install(platform);
  const changes: RouteChange[] = [];
  const unsubscribe = handle.subscribe((event) => changes.push(event));
  assertEquals([globalThis.fetch, history.pushState, history.replaceState], original);
  commit('push', '/b', { tab: 1 });
  commit('replace', '?sort=asc', { tab: 2 });
  commit(null, '?sort=asc'); // updateCurrentEntry changes metadata only.
  commit('traverse', '/a');
  commit('reload', '/a');
  unsubscribe();
  unsubscribe();
  commit('push', '/ignored');
  assertEquals(changes.map(({ kind, url, state }) => [kind, url.href, state]), [
    ['push', 'https://example.test/b', { tab: 1 }],
    ['replace', 'https://example.test/b?sort=asc', { tab: 2 }],
    ['pop', 'https://example.test/a', null],
  ]);
  const later = () => {};
  history.pushState = later;
  await handle.dispose();
  assertEquals(history.pushState, later);
});

Deno.test('native traversal falls back to popstate when the Navigation API is absent', async () => {
  const { platform, commit } = fixture(false);
  const handle = install(platform);
  const kinds: string[] = [];
  handle.subscribe(({ kind }) => kinds.push(kind));
  commit('traverse', '/a');
  await handle.dispose();
  commit('traverse', '/b');
  assertEquals(kinds, ['pop']);
});

Deno.test('handles isolate identical subscriptions and documents', async () => {
  const { platform, commit } = fixture();
  const first = install(platform);
  const second = install(platform);
  const other = fixture();
  const third = install(other.platform);
  const paths: string[] = [];
  const listener = ({ url }: RouteChange) => paths.push(url.pathname);
  first.subscribe(listener);
  second.subscribe(listener);
  commit('push', '/first');
  await first.dispose();
  commit('push', '/second');
  other.commit('push', '/other');
  await second.dispose();
  await third.dispose();
  commit('traverse', '/after');
  assertEquals(paths, ['/first', '/first', '/second']);
  assertThrows(() => first.subscribe(listener), Error, 'disposed');
});

Deno.test('final handle waits for all observed drains and ignores later loads', async () => {
  const { platform, load } = fixture();
  const first = install(platform);
  const second = install(platform);
  const page = load();
  const region = load();
  await first.dispose();
  let done = false;
  const release = second.dispose().then(() => done = true);
  const third = install(platform);
  const later = load();
  page();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(done, false);
  region();
  await release;
  assertEquals(done, true);
  later();
  await third.dispose();
  await second.dispose();
});

Deno.test('programmatic navigation attaches only same-origin HTTP links and cleans up', async () => {
  const { platform, clicks, attached } = fixture();
  const handle = install(platform);
  handle.navigate('orders');
  handle.navigate(new URL('https://example.test/a?b=1'));
  for (const path of ['//elsewhere.test', 'https://user@example.test/', 'javascript:void(0)']) {
    assertThrows(() => handle.navigate(path), TypeError, 'same-origin');
  }
  assertEquals(clicks, ['https://example.test/section/orders', 'https://example.test/a?b=1']);
  assertEquals(attached(), false);
  await handle.dispose();
  assertThrows(() => handle.navigate('/b'), Error, 'disposed');
});
