interface Intent {
  url: string;
  generation: number;
  started: number;
  response: Promise<PartialLoad | undefined>;
  timer: ReturnType<typeof setTimeout>;
}

export interface PartialLoad {
  response: Response;
  finish(): void;
}

export async function fetchPartial(url: string, init: RequestInit = {}): Promise<PartialLoad> {
  const headers = new Headers(init.headers);
  headers.set('Fresh-Partial', 'true');
  // The public coordinator can await a drain across independently bundled
  // entrypoints. Never expose the response, request headers or cancellation.
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
  document.dispatchEvent(new CustomEvent('fresh:partial-load', { detail: { finished } }));
  try {
    const response = await fetch(url, { ...init, headers, mode: 'same-origin', cache: 'no-store' });
    return { response, finish };
  } catch (error) {
    finish();
    throw error;
  }
}

export function local(path: string, base: string = document.baseURI): URL | undefined {
  const url = URL.parse(path, base);
  if (!url || !['http:', 'https:'].includes(url.protocol)) return;
  if (url.origin === location.origin && !url.username && !url.password) return url;
  return undefined;
}

export function partialPath(source?: Element): string | null | undefined {
  return source?.closest('[f-partial]')?.getAttribute('f-partial');
}

export function enabled(source: Element): boolean {
  const owner = source.closest('[f-client-nav]');
  return !!owner && owner.getAttribute('f-client-nav') !== 'false';
}

function emit(action: string, intent: Intent, timeSavedMs?: number) {
  document.dispatchEvent(
    new CustomEvent('intent.prefetch.' + action, {
      detail: { url: intent.url, generation: intent.generation, timeSavedMs },
    }),
  );
}

/** What a page sends with `fresh:prefetch` to read the page of a link before the click. */
interface Request {
  /** The answer waits for the click until this ends. */
  readonly signal?: AbortSignal;
  /** A copy of the answer that the click takes. Only a managed link has one. */
  response?: Promise<Response>;
}

/**
 * Keep the answers that a page asks for before the click. The page decides how long each one
 * counts as fresh, and a click takes it once.
 */
export function holdRequested(signal: AbortSignal): {
  has: (url: string) => boolean;
  take: (url: string) => Promise<PartialLoad | undefined> | undefined;
  clear: () => void;
} {
  const held = new Map<string, Promise<PartialLoad | undefined>>();
  document.addEventListener('fresh:prefetch', (event) => {
    const link = event.target;
    const request = event instanceof CustomEvent ? event.detail as Request | null : null;
    if (
      !(link instanceof HTMLAnchorElement) || !(request?.signal instanceof AbortSignal) ||
      !enabled(link) || link.hasAttribute('download') || link.target && link.target !== '_self' ||
      !local(link.href)
    ) return;
    const url = withoutHash(local(partialPath(link) || link.href)?.href);
    if (!url || held.has(url)) return;
    const load = fetchPartial(url, { signal });
    request.response = load.then(({ response }) => response.clone());
    request.response.catch(() => undefined);
    const answer = load.then(({ response, finish }) => {
      // The network is done at the end of this copy, whether a click takes the answer or not.
      void response.clone().arrayBuffer().catch(() => undefined).finally(finish);
      return response.ok ? { response, finish } : undefined;
    }, () => undefined);
    held.set(url, answer);
    request.signal.addEventListener('abort', () => {
      if (held.get(url) === answer) held.delete(url);
    }, { once: true, signal });
  }, { signal });
  signal.addEventListener('abort', () => held.clear(), { once: true });
  return {
    has: (url) => held.has(withoutHash(url)),
    take(url) {
      const answer = held.get(withoutHash(url));
      held.delete(withoutHash(url));
      return answer;
    },
    clear: () => held.clear(),
  };
}

const withoutHash = (url = '') => url.split('#')[0];

/** A pending response belongs to one direct click. Never clone or cache it. */
export function prefetch(
  signal: AbortSignal,
  generation: () => number,
  isHeld: (url: string) => boolean,
  claimWindowMs = 750,
): {
  claim: (url: string) => Promise<PartialLoad | undefined> | undefined;
  clear: () => void;
} {
  let pending: Intent | undefined;
  function clear() {
    if (!pending) return;
    const entry = pending;
    clearTimeout(entry.timer);
    pending = undefined;
    void entry.response.then(async (load) => {
      if (!load) return;
      try {
        if (load.response.body) await load.response.body.pipeTo(new WritableStream());
        emit('drained', entry);
      } catch {
        // An interrupted speculative read must never trigger a second request.
      } finally {
        load.finish();
      }
    });
  }
  function start(event: Event) {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    if (
      event instanceof MouseEvent &&
      (event.button !== 0 || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)
    ) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href][f-intent="prefetch"]');
    if (
      !link || !enabled(link) || link.hasAttribute('download') ||
      link.target && link.target !== '_self' || !local(link.href) ||
      (link.href.includes('#') || location.hash) &&
        link.href.split('#')[0] === location.href.split('#')[0]
    ) return;
    const connection =
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches) return;
    const url = local(partialPath(link) || link.href);
    if (!url || isHeld(url.href)) return;
    if (pending?.url === url.href && pending.generation === generation()) return;
    clear();
    pending = {
      url: url.href,
      generation: generation(),
      started: performance.now(),
      response: fetchPartial(url.href, { signal }).catch(() => undefined),
      timer: setTimeout(clear, claimWindowMs),
    };
    emit('started', pending);
  }
  for (const type of ['pointerdown', 'touchstart']) {
    document.addEventListener(type, start, { signal, passive: true });
  }
  signal.addEventListener('abort', clear, { once: true });
  return {
    clear,
    claim(url: string) {
      const entry = pending;
      if (!entry) return;
      const saved = performance.now() - entry.started;
      if (entry.url !== url || entry.generation !== generation() || saved > claimWindowMs) {
        clear();
        return;
      }
      pending = undefined;
      clearTimeout(entry.timer);
      emit('claimed', entry, saved);
      return entry.response;
    },
  };
}
