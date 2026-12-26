// Navigation policy adapted from @frsh/fresh dist/client/partials.js. See THIRD_PARTY_NOTICES.md.
import { enabled, local, type PartialLoad, partialPath } from './partials-prefetch.ts';

interface Read {
  url: string;
  region: boolean;
  claim?: boolean;
  /** The answer that the page asked for ahead of the click. */
  taken?: Promise<PartialLoad | undefined>;
}
export type ReadResult = 'applied' | 'missing' | 'stale' | { redirect: URL };
interface Saved extends Read {
  entry: NavigationHistoryEntry;
  view: string;
  position: { left: number; top: number };
}

function position() {
  return { left: scrollX, top: scrollY };
}

/** Track the rendered view separately from an island's native history entries. */
export function installHistory(
  nav: Navigation,
  signal: AbortSignal,
  run: (read: Read) => Promise<ReadResult>,
  take: (url: string) => Promise<PartialLoad | undefined> | undefined,
): void {
  const entries = new Map<string, Saved>();
  function save(saved: Saved) {
    const { entry } = saved;
    const key = entry.key;
    if (entries.get(key)?.entry !== entry) {
      entry.addEventListener('dispose', () => {
        if (entries.get(key)?.entry === entry) entries.delete(key);
      }, { once: true, signal });
    }
    entries.set(key, saved);
  }
  const first = nav.currentEntry;
  if (first) {
    save({ entry: first, view: first.id, url: location.href, region: false, position: position() });
  }

  nav.addEventListener('currententrychange', (event) => {
    const entry = nav.currentEntry;
    const from = entries.get(event.from.key);
    if (!entry || !from || event.navigationType === 'traverse') return;
    from.position = position();
    // pushState creates another address for this view. A managed navigation
    // installs its own view below once the browser has committed the new entry.
    const changed = event.navigationType === 'replace' && entry.url !== event.from.url;
    const destination = changed && entry.url ? local(entry.url) : undefined;
    save({
      ...from,
      entry,
      ...(destination ? { url: destination.href, region: false } : {}),
    });
  }, { signal });

  nav.addEventListener('navigate', (event) => {
    if (
      !event.canIntercept || event.defaultPrevented || event.downloadRequest !== null ||
      event.hashChange || event.navigationType === 'reload' || event.formData
    ) return;
    const source = event.sourceElement ?? undefined;
    const traverse = event.navigationType === 'traverse';
    if (traverse ? !event.destination.sameDocument : !source || !enabled(source)) return;
    const previous = nav.currentEntry;
    const dest = local(event.destination.url);
    if (!dest || !previous) return;
    const from = entries.get(previous.key);
    const saved = traverse ? entries.get(event.destination.key) : undefined;
    if (from) from.position = position();
    // Leave native tabs alone, but restore the right DOM across multi-step
    // jumps to or from a different managed view.
    if (traverse && (!saved || saved.view === from?.view)) return;
    const override = partialPath(source);
    const url = override ? local(override)?.href : saved?.url ?? dest.href;
    if (!url) return;
    const region = !!override || !!saved?.region;
    const keep = region || source?.closest('[f-no-scroll]');
    const restore = saved?.position ?? (keep ? undefined : { left: 0, top: 0 });
    // The page may give its answers up as soon as the address changes. The click comes first.
    const taken = !traverse && source instanceof HTMLAnchorElement ? take(url) : undefined;
    event.intercept({
      scroll: 'manual',
      focusReset: 'manual',
      async handler() {
        const entry = nav.currentEntry;
        if (!entry) return;
        save({
          entry,
          view: saved?.view ?? entry.id,
          url,
          region,
          position: restore ?? position(),
        });
        const result = await run({
          url,
          region,
          claim: !traverse && source instanceof HTMLAnchorElement &&
            source.getAttribute('f-intent') === 'prefetch',
          taken,
        });
        if (signal.aborted || nav.currentEntry !== entry) return;
        if (result === 'missing' && (traverse || !region)) {
          // A partial endpoint may only exist in the previous page shell.
          // Restore the visible document by GET, never the partial URL.
          // The intercepted entry already owns the visible URL. Replacing
          // that URL with its own fragment would only scroll the old DOM.
          location.reload();
        } else if (result === 'applied' || typeof result === 'object') {
          if (restore) scrollTo({ ...restore, behavior: 'instant' });
          // Only this entry can adopt the server's final page URL. A region
          // endpoint never owns the address bar, even when its GET redirects.
          if (typeof result === 'object' && result.redirect.href !== location.href) {
            history.replaceState(history.state, '', result.redirect.href);
          }
        }
      },
    });
  }, { signal });
}
