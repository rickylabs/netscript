import '../assets/search.css';
import { findsWord, highlightErrorParts, type Hit, rank } from './rank.ts';

interface Pagefind {
  init(): Promise<void>;
  search(
    query: string,
  ): Promise<
    { results: { data(): Promise<{ url: string; excerpt: string; meta: { title: string } }> }[] }
  >;
}
const base = document.querySelector<HTMLElement>('.docs-header, .manifest-shell')!.dataset.base!;
const storage = 'docs-recent:' + base;
const htmlParser = new DOMParser();

function decodeExcerpt(excerpt: string): string {
  return htmlParser.parseFromString(excerpt.replace(/<\/?mark>/g, ''), 'text/html').body
    .textContent ?? '';
}

async function load() {
  const [response, engine]: [Response, Pagefind] = await Promise.all([
    fetch(base + 'search.json'),
    import(/* @vite-ignore */ base + 'pagefind/pagefind.js'),
  ]);
  if (!response.ok) throw new Error(response.statusText);
  const index: Hit[] = await response.json();
  await engine.init();
  return { index, engine };
}
let data = load().catch(() => null);
const dialog = document.createElement('dialog');
dialog.className = 'search';
dialog.setAttribute('aria-label', 'Search the documentation');
dialog.innerHTML = `
<div class="search-bar"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4h11v11H4zM15 15l5.5 5.5"/></svg>
<textarea rows="1" aria-label="Search or paste an error" aria-autocomplete="list" aria-controls="matches" placeholder="Search or paste an error" autocomplete="off"></textarea>
<button type="button" aria-label="Close search">×</button></div>
<div class="search-scopes"></div>
<div class="search-body"><div class="search-list" tabindex="0" role="region" aria-label="Search results">
<div role="status"></div><div id="matches" role="listbox" aria-label="Results"></div>
<div class="search-help"></div></div><div class="search-preview"></div></div>
<div class="search-keys"><kbd>↑ ↓</kbd> Move <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close</div>`;
document.body.append(dialog);
const input = dialog.querySelector('textarea')!;
const filters = dialog.querySelector<HTMLElement>('.search-scopes')!;
const status = dialog.querySelector<HTMLElement>('[role=status]')!;
const matches = dialog.querySelector<HTMLElement>('#matches')!;
const preview = dialog.querySelector<HTMLElement>('.search-preview')!;
const help = dialog.querySelector<HTMLElement>('.search-help')!;
dialog.querySelector('button')!.onclick = () => dialog.close();
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});

let scope = 'All';
let selected = 0;
let revision = 0;
let hits: Hit[] = [];
let recent: string[] = [];
try {
  const saved = JSON.parse(localStorage.getItem(storage) ?? '[]');
  if (Array.isArray(saved)) recent = saved;
} catch { /* Private browsing can disable storage. */ }

function remember(url?: string) {
  recent = url ? [url, ...recent.filter((item) => item !== url)].slice(0, 4) : [];
  try {
    localStorage.setItem(storage, JSON.stringify(recent));
  } catch { /* Keep this session's list. */ }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function metaRow(labels: readonly string[]): HTMLElement {
  const el = document.createElement('small');
  el.className = 'search-meta';
  for (const label of labels) {
    el.append(element('span', label));
  }
  return el;
}

function choose(i: number) {
  matches.children[selected]?.setAttribute('aria-selected', 'false');
  selected = i;
  const hit = hits[i];
  if (!hit) return;
  const row = matches.children[i];
  input.setAttribute('aria-activedescendant', row.id);
  row.setAttribute('aria-selected', 'true');
  const link = element('a', hit.url.includes('#') ? 'Open section' : 'Open page');
  link.href = hit.url;
  link.onclick = () => navigate(hit);
  const previewLabels = hit.page === hit.scope ? [hit.scope] : [hit.scope, hit.page];
  if (hit.current) previewLabels.push('Current docs');
  preview.replaceChildren(
    metaRow(previewLabels),
    element('h2', hit.name),
    element('p', hit.summary),
    link,
  );
}
function navigate(hit: Hit) {
  remember(hit.url);
  dialog.close();
  document.querySelector<HTMLDialogElement>('dialog.docs-sheet[open]')?.close();
}

function render(all: Hit[], q: string) {
  filters.replaceChildren();
  filters.hidden = !q;
  for (const name of ['All', 'Guides', 'Concepts', 'Reference', 'CLI', 'Errors']) {
    const count = all.filter((h) => name === 'All' || h.scope === name).length;
    const button = element('button', name + (q ? ' ' + count : ''));
    button.type = 'button';
    button.setAttribute('aria-pressed', String(scope === name));
    button.onclick = () => {
      scope = name;
      render(all, q);
      input.focus();
    };
    filters.append(button);
  }
  filters.append(
    element('small', document.querySelector<HTMLMetaElement>('[name=netscript-version]')!.content),
  );
  hits = all.filter((h) => scope === 'All' || h.scope === scope);
  matches.replaceChildren();
  preview.replaceChildren();
  help.replaceChildren();
  input.removeAttribute('aria-activedescendant');
  status.textContent = !hits.length
    ? 'No page matches “' + q + '”'
    : q
    ? hits.length + (hits.length === 1 ? ' result' : ' results')
    : recent.length
    ? 'Recent pages and suggestions'
    : 'Suggested pages';
  if (!hits.length) {
    help.append(
      element('p', 'Try another filter or search for the error without paths and numbers.'),
    );
    const report = element('a', 'Report a missing page');
    report.href = 'https://github.com/rickylabs/netscript/issues/new/choose';
    help.append(report);
  }
  if (!q && recent.length) {
    const clear = element('button', 'Clear recent pages');
    clear.type = 'button';
    clear.onclick = () => {
      remember();
      input.focus();
      update();
    };
    help.append(clear);
  }
  hits.forEach((hit, i) => {
    const row = element('a', '');
    row.href = hit.url;
    row.id = 'match-' + i;
    row.tabIndex = -1;
    if (hit.kind === 'Error') row.className = 'search-error';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    const name = element('strong', hit.name);
    const start = hit.name.toLowerCase().indexOf(q.toLowerCase());
    if (q && start >= 0) {
      name.replaceChildren(
        hit.name.slice(0, start),
        element('mark', hit.name.slice(start, start + q.length)),
        hit.name.slice(start + q.length),
      );
    } else if (q && hit.kind === 'Error') {
      const parts = highlightErrorParts(hit.name, q);
      if (parts) {
        name.replaceChildren(
          ...parts.map(([text, marked]) => (marked ? element('mark', text) : text)),
        );
      }
    }
    const labels = hit.kind === 'Title'
      ? [hit.scope]
      : [hit.kind, hit.name === hit.page ? hit.scope : hit.page];
    if (hit.current) labels.push('Current docs');
    row.append(
      metaRow(labels),
      name,
      element('span', hit.summary),
    );
    row.onmouseenter = () => choose(i);
    row.onclick = () => navigate(hit);
    matches.append(row);
  });
  choose(0);
  matches.parentElement!.scrollTop = 0;
}
async function update() {
  const id = ++revision;
  const q = input.value.trim().replace(/\s+/g, ' ');
  hits = [];
  matches.replaceChildren();
  help.replaceChildren();
  preview.replaceChildren();
  input.removeAttribute('aria-activedescendant');
  status.textContent = 'Searching…';
  try {
    const resources = await data;
    if (!resources) throw new Error();
    if (id !== revision) return;
    const { index, engine } = resources;
    if (!q) {
      const pages = index.filter((h) => h.kind === 'Title' && !h.current);
      const saved = recent.flatMap((url) => index.find((h) => h.url === url) ?? []);
      render([...saved, ...pages.filter((h) => !recent.includes(h.url)).slice(0, 4)], q);
      return;
    }
    const exact = rank(index, q);
    // A title, command or symbol can answer before Pagefind fetches the matching text.
    const results = exact.slice(0, 30);
    const initial = results.length;
    if (initial) render([...results], q);
    const found = await engine.search(q);
    if (id !== revision) return;
    const body = await Promise.all(found.results.slice(0, 20).map((r) => r.data()));
    if (id !== revision) return;
    for (const { url, excerpt, meta } of body) {
      if (!findsWord(excerpt, q)) continue;
      const path = new URL(url, location.origin).pathname;
      const title = index.find((h) => h.kind === 'Title' && h.url === path);
      if (!results.some((h) => h.url.split('#')[0] === path)) {
        results.push({
          name: title?.name ?? meta.title,
          page: meta.title,
          kind: 'Text',
          url: path,
          scope: title?.scope ?? 'Guides',
          summary: decodeExcerpt(excerpt),
        });
      }
    }
    // Keep keyboard selection stable if the reader has started navigating.
    if (!hits.length || (selected === 0 && results.length > initial)) {
      render(results, q);
    }
  } catch {
    if (id !== revision || hits.length) return;
    status.textContent = 'Search could not load.';
    const retry = element('button', 'Try again');
    retry.type = 'button';
    retry.onclick = () => {
      data = load().catch(() => null);
      update();
      input.focus();
    };
    const browse = element('a', 'Browse the documentation');
    browse.href = '#site-links';
    browse.onclick = () => dialog.close();
    help.append(retry, browse);
  }
}
input.oninput = () => {
  scope = 'All';
  update();
};
input.onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') event.preventDefault();
  if (!hits.length) return;
  if (event.key === 'Enter') {
    matches.querySelectorAll('a')[selected].click();
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    choose((selected + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    matches.children[selected].scrollIntoView({ block: 'nearest' });
  }
};
export function open(): void {
  if (!dialog.open) {
    input.value = '';
    scope = 'All';
    dialog.showModal();
    update();
  }
  input.focus();
}
