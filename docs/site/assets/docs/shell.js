// Native dialogs own focus trapping, Escape handling and the mobile navigation lifecycle.
const root = document.documentElement;
const schemeToggle = document.querySelector('[data-theme-toggle]');
const preference = matchMedia('(prefers-color-scheme: dark)');
let savedScheme;
try {
  savedScheme = localStorage.getItem('ns-theme');
} catch { /* Storage is optional. */ }
function setScheme(scheme) {
  root.dataset.scheme = scheme;
  schemeToggle?.setAttribute(
    'aria-label',
    `Switch to ${scheme === 'dark' ? 'light' : 'dark'} scheme`,
  );
}
setScheme(root.dataset.scheme === 'dark' ? 'dark' : 'light');
schemeToggle?.addEventListener('click', () => {
  savedScheme = root.dataset.scheme === 'dark' ? 'light' : 'dark';
  setScheme(savedScheme);
  try {
    localStorage.setItem('ns-theme', savedScheme);
  } catch { /* Keep the live choice. */ }
});
preference.addEventListener('change', (event) => {
  if (savedScheme !== 'light' && savedScheme !== 'dark') {
    setScheme(event.matches ? 'dark' : 'light');
  }
});

const sidebar = document.querySelector('[data-sidebar]');
const drawer = document.querySelector('#navigation-dialog');
const trigger = document.querySelector('[data-sidebar-toggle]');
const mobile = matchMedia('(max-width: 960px)');
if (sidebar && drawer instanceof HTMLDialogElement && trigger) {
  const slot = document.createComment('Desktop navigation position');
  sidebar.before(slot);
  const positionNavigation = () => {
    if (!mobile.matches && drawer.open) drawer.close();
    if (mobile.matches) drawer.append(sidebar);
    else slot.after(sidebar);
    sidebar.open = true;
  };
  positionNavigation();
  mobile.addEventListener('change', positionNavigation);
  trigger.addEventListener('click', () => {
    drawer.showModal();
    trigger.setAttribute('aria-expanded', 'true');
  });
  drawer.addEventListener('close', () => trigger.setAttribute('aria-expanded', 'false'));
  drawer.querySelector('[data-sidebar-close]')?.addEventListener('click', () => drawer.close());
  drawer.addEventListener('click', (event) => {
    if (event.target === drawer) drawer.close();
  });
}
root.classList.add('js');

// The search palette script loads on first use. The shell owns the dialog lifecycle: trigger,
// shortcuts, Escape, focus return and the reload fallback, so they work before the script arrives.
const searchDialog = document.querySelector('#search-dialog');
const searchTrigger = document.querySelector('[data-search-trigger]');
let searchModule;
let searchOpener;
function openSearch() {
  if (!(searchDialog instanceof HTMLDialogElement) || searchDialog.open) return;
  searchOpener = document.activeElement;
  searchDialog.returnValue = '';
  searchDialog.showModal();
  searchTrigger?.setAttribute('aria-expanded', 'true');
  // Focus first, so a query typed while the script loads lands in the field.
  searchDialog.querySelector('#search-query').focus();
  searchModule ??= import('./search.js');
  searchModule.then((search) => search.opened(), () => {
    // A failed load keeps the trigger usable: the next open tries again.
    searchModule = undefined;
    if (!searchDialog.open) return;
    searchDialog.dataset.state = 'error';
    searchDialog.querySelector('[data-search-status]').textContent =
      'Search is unavailable. Reload the page or browse the documentation navigation.';
    searchDialog.querySelector('[data-search-count]').textContent = 'Pagefind unavailable';
    searchDialog.querySelector('[data-search-retry]').hidden = false;
  });
}
searchTrigger?.addEventListener('click', (event) => {
  event.preventDefault();
  openSearch();
});
searchTrigger?.addEventListener('keydown', (event) => {
  if (event.key === ' ') {
    event.preventDefault();
    openSearch();
  }
});
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (searchDialog?.open) searchDialog.close();
    else openSearch();
  }
});
searchDialog?.querySelector('#search-query').addEventListener('keydown', (event) => {
  // Enter never submits the dialog form; the palette opens the selected result.
  if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
});
searchDialog?.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    searchDialog.close();
  }
});
searchDialog?.addEventListener('click', (event) => {
  if (event.target === searchDialog) searchDialog.close();
});
searchDialog?.querySelector('[data-search-retry]').addEventListener(
  'click',
  () => location.reload(),
);
searchDialog?.addEventListener('close', () => {
  if (searchDialog.open) return;
  searchTrigger?.setAttribute('aria-expanded', 'false');
  // Opening a result navigates away; any other close returns focus to where search opened.
  if (
    searchDialog.returnValue !== 'navigate' && searchOpener instanceof HTMLElement &&
    searchOpener.isConnected
  ) searchOpener.focus();
});

// Keep the standard Pagefind UI independent of the palette, and load it on demand.
const fallback = document.querySelector('#search-fallback');
let fallbackReady = false;
fallback?.addEventListener('toggle', async () => {
  if (!fallback.open || fallbackReady) return;
  const target = fallback.querySelector('#search');
  fallbackReady = true;
  target.textContent = 'Loading search…';
  try {
    const bundle = new URL('../../pagefind/', import.meta.url);
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('pagefind-ui.css', bundle).href;
    document.head.append(stylesheet);
    if (!globalThis.PagefindUI) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL('pagefind-ui.js', bundle).href;
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    target.replaceChildren();
    new globalThis.PagefindUI({
      element: '#search',
      bundlePath: bundle.pathname,
      showImages: false,
      resetStyles: false,
    });
  } catch {
    fallbackReady = false;
    target.textContent = 'Search is unavailable. Use the navigation to browse the documentation.';
  }
});

// Multi-channel docs version switcher: preserve relative page path & hydrate live labels from versions.json.
const versionSwitcher = document.querySelector('[data-version-switcher]');
if (versionSwitcher instanceof HTMLDetailsElement) {
  const currentMount = versionSwitcher.dataset.mountPath || '/netscript/';
  const versionsUrl = versionSwitcher.dataset.versionsUrl;
  const rewriteHref = (targetMount) => {
    const pathname = location.pathname;
    if (!pathname.startsWith(currentMount)) return null;
    const suffix = pathname.slice(currentMount.length).replace(/^\/+/, '');
    return suffix ? `${targetMount}${suffix}` : targetMount;
  };
  for (const link of document.querySelectorAll('a[data-channel-link][data-channel-mount]')) {
    const mount = link.getAttribute('data-channel-mount');
    const rewritten = mount ? rewriteHref(mount) : null;
    if (rewritten) link.setAttribute('href', rewritten);
  }
  document.addEventListener('click', (event) => {
    if (versionSwitcher.open && !versionSwitcher.contains(event.target)) {
      versionSwitcher.open = false;
    }
  });
  versionSwitcher.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && versionSwitcher.open) {
      event.preventDefault();
      versionSwitcher.open = false;
      versionSwitcher.querySelector('summary')?.focus();
    }
  });
  let versionsLoaded = false;
  const loadVersions = () => {
    if (versionsLoaded || !versionsUrl) return;
    versionsLoaded = true;
    fetch(versionsUrl, { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .then((manifest) => {
        if (!manifest || !Array.isArray(manifest.channels)) return;
        const available = new Map(manifest.channels.map((entry) => [entry.id, entry]));
        for (const link of document.querySelectorAll('a[data-channel-link]')) {
          const id = link.getAttribute('data-channel-link');
          if (id && !available.has(id)) link.setAttribute('hidden', '');
          else link.removeAttribute('hidden');
        }
        for (const badge of document.querySelectorAll('[data-channel-version]')) {
          const id = badge.getAttribute('data-channel-version');
          const entry = id ? available.get(id) : undefined;
          if (entry && typeof entry.version === 'string') badge.textContent = entry.version;
        }
        const current = available.get(versionSwitcher.dataset.currentChannel);
        const currentLabel = versionSwitcher.querySelector('[data-current-version-label]');
        const summary = versionSwitcher.querySelector('summary');
        if (current && currentLabel && typeof current.version === 'string') {
          currentLabel.textContent = current.version;
          summary?.setAttribute('aria-label', `Documentation version ${current.version}`);
        }
      })
      .catch(() => {/* versions.json is optional in local/PR previews */});
  };
  versionSwitcher.addEventListener('toggle', () => {
    if (versionSwitcher.open) loadVersions();
  });
  trigger?.addEventListener('click', loadVersions);
}
