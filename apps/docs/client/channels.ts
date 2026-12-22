/** Multi-channel version switcher: preserves relative page path and lazily hydrates versions.json. */
interface VersionEntry {
  id?: string;
  version?: string;
}

/** Rewrite a location pathname/search/hash onto another docs channel mount. */
export function rewriteChannelUrl(
  pathname: string,
  search: string,
  hash: string,
  currentMount: string,
  targetMount: string,
  rootOnly = false,
): string | null {
  if (rootOnly) return targetMount;
  if (!pathname.startsWith(currentMount)) return null;
  const suffix = pathname.slice(currentMount.length).replace(/^\/+/, '');
  return (suffix ? `${targetMount}${suffix}` : targetMount) + search + hash;
}

/** Wire channel links, lazy versions.json hydration, and keyboard/outside-click dismissal. */
export function enhanceChannels(
  doc: Document = document,
  loc: Pick<Location, 'pathname' | 'search' | 'hash'> = location,
  fetchImpl: typeof fetch = fetch,
): void {
  const switcher = doc.querySelector<HTMLDetailsElement>('[data-version-switcher]');
  const currentChannel = switcher?.dataset.currentChannel;
  const currentMount = switcher?.dataset.mountPath ||
    doc.querySelector<HTMLElement>('[data-base]')?.dataset.base || '/netscript/';
  const versionsUrl = switcher?.dataset.versionsUrl;

  function syncLinks(): void {
    for (
      const link of doc.querySelectorAll<HTMLAnchorElement>(
        'a[data-channel-link][data-channel-mount]',
      )
    ) {
      const id = link.getAttribute('data-channel-link');
      const mount = link.getAttribute('data-channel-mount');
      const rootOnly = link.closest('[data-channel-root-only]') !== null &&
        id !== currentChannel;
      const rewritten = mount
        ? rewriteChannelUrl(loc.pathname, loc.search, loc.hash, currentMount, mount, rootOnly)
        : null;
      if (rewritten) link.setAttribute('href', rewritten);
    }
  }

  syncLinks();
  globalThis.addEventListener('hashchange', syncLinks);

  let versionsLoaded = false;
  function loadVersions(): void {
    if (versionsLoaded || !versionsUrl) return;
    versionsLoaded = true;
    fetchImpl(versionsUrl, { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .then((manifest: { channels?: VersionEntry[] } | null) => {
        if (!manifest || !Array.isArray(manifest.channels)) return;
        const available = new Map<string, VersionEntry>();
        for (const entry of manifest.channels) {
          if (typeof entry.id === 'string') available.set(entry.id, entry);
        }
        for (const link of doc.querySelectorAll<HTMLAnchorElement>('a[data-channel-link]')) {
          const id = link.getAttribute('data-channel-link');
          if (id && !available.has(id)) link.setAttribute('hidden', '');
          else link.removeAttribute('hidden');
        }
        for (const badge of doc.querySelectorAll<HTMLElement>('[data-channel-version]')) {
          const id = badge.getAttribute('data-channel-version');
          const entry = id ? available.get(id) : undefined;
          if (entry && typeof entry.version === 'string') badge.textContent = entry.version;
        }
        const current = switcher?.dataset.currentChannel
          ? available.get(switcher.dataset.currentChannel)
          : undefined;
        const label = switcher?.querySelector<HTMLElement>('[data-current-version-label]');
        const summary = switcher?.querySelector('summary');
        if (current && label && typeof current.version === 'string') {
          label.textContent = current.version;
          summary?.setAttribute('aria-label', `Documentation version ${current.version}`);
        }
      })
      .catch(() => {/* versions.json is optional in local/PR previews */});
  }

  if (switcher) {
    doc.addEventListener('click', (event) => {
      const target = event.target as Node | null;
      if (switcher.open && target && !switcher.contains(target)) {
        switcher.open = false;
      }
    });
    switcher.addEventListener('focusout', (event) => {
      const next = (event as FocusEvent).relatedTarget as Node | null;
      if (switcher.open && next && !switcher.contains(next)) {
        switcher.open = false;
      }
    });
    switcher.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && switcher.open) {
        event.preventDefault();
        switcher.open = false;
        switcher.querySelector<HTMLElement>('summary')?.focus();
      }
    });
    switcher.addEventListener('toggle', () => {
      if (switcher.open) {
        syncLinks();
        loadVersions();
      }
    });
  }

  doc.querySelector('.docs-mobile > details > summary')?.addEventListener('click', () => {
    syncLinks();
    loadVersions();
  });
}
