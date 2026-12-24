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

/** The partial that a plain click on this link reads, unless the browser opens the link itself. */
function managedUrl(link: HTMLAnchorElement): string | undefined {
  const target = link.getAttribute('target') ||
    document.querySelector('base[target]')?.getAttribute('target');
  if (
    !link.hasAttribute('href') || !enabled(link) || link.hasAttribute('download') ||
    target && target.toLowerCase() !== '_self' || !local(link.href) ||
    (link.href.includes('#') || location.hash) &&
      link.href.split('#')[0] === location.href.split('#')[0]
  ) return;
  return local(partialPath(link) || link.href)?.href;
}

function savesData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !!connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches;
}

function emit(action: string, intent: Omit<Intent, 'response' | 'timer'>, timeSavedMs?: number) {
  document.dispatchEvent(
    new CustomEvent('intent.prefetch.' + action, {
      detail: { url: intent.url, generation: intent.generation, timeSavedMs },
    }),
  );
}

/** What a page sends with `intent.prefetch.request` on a link, to read its page before the click. */
interface PrefetchRequest {
  /** The answer waits for a click until this ends. */
  signal: AbortSignal;
  /** A copy of the answer for the page. It is missing when a click would not read a partial. */
  response?: Promise<Response>;
}

interface Requested extends Omit<Intent, 'timer'> {
  /** The hash is no part of a request. A link to another section reads the same answer. */
  key: string;
  /** Ends with the last byte of the answer, whatever its status is. */
  read: Promise<unknown>;
  /** Ends with the wait for a click, so that a long signal of the page keeps no old answers. */
  over: AbortController;
}

const withoutHash = (url: string) => url.split('#')[0];

/**
 * Keep the answers that a page asks for ahead of a click. The page decides how long each of them
 * counts as fresh. One click takes one answer.
 */
export function requested(signal: AbortSignal, generation: () => number): {
  has: (url: string) => boolean;
  take: (url: string) => Promise<PartialLoad | undefined> | undefined;
  clear: () => void;
} {
  const held = new Map<string, Requested>();
  function release(entry: Requested) {
    held.delete(entry.key);
    entry.over.abort();
  }
  function drop(entry: Requested) {
    if (held.get(entry.key) !== entry) return;
    release(entry);
    entry.read.then(() => emit('drained', entry), () => undefined);
  }
  function clear() {
    for (const entry of held.values()) drop(entry);
  }
  document.addEventListener('intent.prefetch.request', (event) => {
    const request = event instanceof CustomEvent ? event.detail as PrefetchRequest | null : null;
    const link = event.target;
    if (
      !(link instanceof HTMLAnchorElement) || !(request?.signal instanceof AbortSignal) ||
      request.signal.aborted || savesData()
    ) return;
    const url = managedUrl(link);
    if (!url || held.has(withoutHash(url))) return;
    const load = fetchPartial(url, { signal });
    const copy = load.then(({ response }) => response.clone());
    // The page may have no use for its copy any more.
    copy.catch(() => undefined);
    const read = load.then(async ({ response, finish }) => {
      try {
        await response.clone().body?.pipeTo(new WritableStream());
      } finally {
        finish();
      }
    });
    const entry: Requested = {
      key: withoutHash(url),
      url,
      generation: generation(),
      started: performance.now(),
      read,
      over: new AbortController(),
      // A click that comes before the end of the answer waits for it.
      response: load.then(({ response }) => response.ok ? read.then(() => load) : undefined)
        .catch(() => undefined),
    };
    held.set(entry.key, entry);
    // A failure is no answer for a click. The page can ask again as soon as it knows of it.
    load.then(({ response }) => response.ok || drop(entry), () => drop(entry));
    read.catch(() => drop(entry));
    request.signal.addEventListener('abort', () => drop(entry), { signal: entry.over.signal });
    emit('started', entry);
    request.response = copy;
  }, { signal });
  signal.addEventListener('abort', clear, { once: true });
  return {
    clear,
    has: (url) => held.has(withoutHash(url)),
    take(url) {
      const entry = held.get(withoutHash(url));
      if (!entry) return;
      release(entry);
      emit('claimed', entry, performance.now() - entry.started);
      return entry.response;
    },
  };
}

/** A pending response belongs to one direct click. Never clone or cache it. */
export function prefetch(
  signal: AbortSignal,
  generation: () => number,
  isRequested: (url: string) => boolean,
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
    const url = link && managedUrl(link);
    if (!url || savesData() || isRequested(url)) return;
    if (pending?.url === url && pending.generation === generation()) return;
    clear();
    pending = {
      url,
      generation: generation(),
      started: performance.now(),
      response: fetchPartial(url, { signal }).catch(() => undefined),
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
