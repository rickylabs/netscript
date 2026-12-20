import type { PartialNavigationCoordinator, RouteChange } from './types.ts';

type NavigationListener = (change: RouteChange) => void;

/** Browser ownership seam for focused tests. Not exported by the package. */
export interface NavigationPlatform {
  readonly document: Document;
  readonly history: Pick<History, 'state'>;
  readonly location: Pick<Location, 'origin' | 'href'>;
  readonly navigation?: Navigation;
}

class NavigationObserver {
  readonly lifetime = new AbortController();
  readonly listeners = new Set<NavigationListener>();
  readonly pending = new Set<Promise<void>>();
  references = 0;

  constructor(readonly platform: NavigationPlatform) {
    const { document, navigation } = platform;
    const { signal } = this.lifetime;
    // A single committed-entry event covers intercepted links, programmatic
    // history mutations and traversal. Observing popstate as well would
    // deliver Back/Forward twice.
    if (navigation) {
      navigation.addEventListener('currententrychange', ({ navigationType }) => {
        if (navigationType === 'push' || navigationType === 'replace') {
          this.emit(navigationType);
        } else if (navigationType === 'traverse') {
          this.emit('pop');
        }
      }, { signal });
    } else {
      document.defaultView?.addEventListener('popstate', () => this.emit('pop'), { signal });
    }

    // The runtime alone reads the body and fences stale writes. Observe its
    // completion without taking ownership of any request, reader or signal.
    document.addEventListener('fresh:partial-load', (event) => {
      const finished = (event as CustomEvent<{ finished: Promise<void> }>).detail?.finished;
      if (!(finished instanceof Promise)) return;
      this.pending.add(finished);
      const remove = () => this.pending.delete(finished);
      finished.then(remove, remove);
    }, { signal });
  }

  private emit(kind: RouteChange['kind']): void {
    const { history, location } = this.platform;
    const change = { kind, state: history.state, url: new URL(location.href) };
    for (const listener of [...this.listeners]) listener(change);
  }

  navigate(href: string | URL): void {
    const { document, location } = this.platform;
    const url = new URL(href, location.href);
    if (
      url.origin !== location.origin || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password
    ) {
      throw new TypeError('Partial navigation requires a same-origin URL');
    }
    // An attached source element opts in to the same runtime policy as a
    // user-activated link. Browsers without interception load the document.
    const anchor = document.createElement('a');
    anchor.href = url.href;
    anchor.setAttribute('f-client-nav', 'true');
    (document.body ?? document.documentElement).append(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  }
}

const installations = new WeakMap<Document, NavigationObserver>();

export function installPartialNavigationCoordinatorForPlatform(
  platform: NavigationPlatform,
): PartialNavigationCoordinator {
  const { document } = platform;
  const shared = installations.get(document) ?? new NavigationObserver(platform);
  installations.set(document, shared);
  shared.references++;
  const subscriptions = new Set<NavigationListener>();
  let released = false;
  return {
    navigate(href): void {
      if (released) throw new Error('Partial navigation handle is disposed');
      shared.navigate(href);
    },
    subscribe(listener): () => void {
      if (released) throw new Error('Partial navigation handle is disposed');
      // Two handles may subscribe with the same function and dispose independently.
      const callback: NavigationListener = (change) => listener(change);
      subscriptions.add(callback);
      shared.listeners.add(callback);
      return () => {
        subscriptions.delete(callback);
        shared.listeners.delete(callback);
      };
    },
    async dispose(): Promise<void> {
      if (released) return;
      released = true;
      for (const callback of subscriptions) shared.listeners.delete(callback);
      subscriptions.clear();
      if (--shared.references === 0) {
        installations.delete(document);
        shared.lifetime.abort();
        await Promise.allSettled(shared.pending);
      }
    },
  };
}

/**
 * Observe committed route changes and activate same-origin links through Fresh.
 *
 * Repeated installation shares one observer per document. Fresh owns request
 * ordering and DOM updates independently of the observer's lifetime.
 *
 * @returns A reference-counted navigation lifecycle handle.
 * @throws {TypeError} When called outside a browser document.
 *
 * @example
 * ```ts
 * const navigation = installPartialNavigationCoordinator();
 * navigation.navigate('/dashboard');
 * await navigation.dispose();
 * ```
 */
export function installPartialNavigationCoordinator(): PartialNavigationCoordinator {
  if (typeof document === 'undefined' || !document.defaultView) {
    throw new TypeError('Partial navigation requires a browser document');
  }
  const { history, location, navigation } = document.defaultView;
  return installPartialNavigationCoordinatorForPlatform({
    document,
    history,
    location,
    navigation,
  });
}
