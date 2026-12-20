interface Intent {
  url: string;
  generation: number;
  started: number;
  response: Promise<PartialLoad | undefined>;
  timer: ReturnType<typeof setTimeout>;
}

interface PartialLoad {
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

/** A pending response belongs to one direct click. Never clone or cache it. */
export function prefetch(signal: AbortSignal, generation: () => number, claimWindowMs = 750): {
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
    if (!url) return;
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
