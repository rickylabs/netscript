// Partial payload protocol adapted from @frsh/fresh dist/client/partials.js. See THIRD_PARTY_NOTICES.md.
import type { BootState } from './boot.ts';
import { applyHead } from './head.ts';
import { markers, range, type Region } from './markers.ts';
import type { Slots } from './slot.ts';

const empty: BootState = { islands: [], events: [], signals: [] };

// Only an explicitly marked module from the same-origin partial protocol can run.
// Static module imports preserve identity with the original island constructors.
function revive(script: HTMLScriptElement | null, signal: AbortSignal): Promise<BootState> {
  if (!script) return Promise.resolve(empty);
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const name = 'fresh-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    const module = document.createElement('script');
    // Preserve native module resolution, identity and the document's script policy.
    // Inline modules do not reliably fire load/error on evaluation or parse failure.
    const timer = setTimeout(stop, 15000);
    function cleanup() {
      clearTimeout(timer);
      document.removeEventListener(name, receive);
      signal.removeEventListener('abort', stop);
      module.onerror = null;
      module.remove();
    }
    function receive(event: Event) {
      const data = (event as CustomEvent<BootState>).detail;
      if (!data || ![data.events, data.islands, data.signals].every(Array.isArray)) return stop();
      cleanup();
      resolve(data);
    }
    function stop() {
      cleanup();
      reject(signal.reason ?? new TypeError('Invalid partial module'));
    }
    const code = script.textContent;
    const at = code.indexOf('const data=');
    if (at < 0 || !/^const data=\s*[^;\s]/.test(code.slice(at))) return stop();
    document.addEventListener(name, receive, { once: true });
    signal.addEventListener('abort', stop, { once: true });
    module.type = 'module';
    module.onerror = stop;
    const send = 'document.dispatchEvent(new CustomEvent(' + JSON.stringify(name);
    module.textContent = code.slice(0, at) + '\ntry {\n' + code.slice(at) + '\n' +
      send + ',{detail:data}));\n} catch { ' + send + ')); }';
    try {
      document.head.append(module);
    } catch {
      stop();
    }
  });
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

// Keep values edited even after submit, without replacing server-owned hidden fields.
function retainInputs(form: HTMLFormElement, fragment: DocumentFragment) {
  // Inert documents resolve relative actions against about:blank. Use the
  // live base for both sides and never guess between ambiguous id-less forms.
  const action = (el: Element) =>
    URL.parse(el.getAttribute('action') || location.href, document.baseURI)?.href;
  const id = form.getAttribute('id');
  const path = action(form);
  const candidates = Array.from(fragment.querySelectorAll('form')).filter((el) =>
    id ? el.getAttribute('id') === id : path && action(el) === path
  );
  if (candidates.length !== 1) return;
  const [next] = candidates;
  const fields = (scope: Element) =>
    Array.from(scope.querySelectorAll<Field>('input[name],textarea[name],select[name]'));
  const incoming = fields(next);
  for (const field of fields(form)) {
    if (['hidden', 'file', 'submit', 'password'].includes(field.type)) continue;
    const choice = field.type === 'checkbox' || field.type === 'radio';
    const i = incoming.findIndex((el) =>
      el.name === field.name && el.type === field.type &&
      (!choice || el.value === field.value)
    );
    if (i === -1) continue;
    const [match] = incoming.splice(i, 1);
    if (
      field instanceof HTMLInputElement && match instanceof HTMLInputElement &&
      choice
    ) {
      match.checked = field.checked;
    } else if (
      field instanceof HTMLSelectElement && match instanceof HTMLSelectElement && field.multiple
    ) {
      const selected = new Set(Array.from(field.selectedOptions, (option) => option.value));
      for (const option of match.options) option.selected = selected.has(option.value);
    } else match.value = field.value;
  }
}

// The server emits a head, outermost marker pairs, then an optional binding
// module. Parse each pair in its real parent context, in an inert document.
// A single HTML template loses rows after title/ordinary flow content.
function parse(html: string, live: Region[]) {
  const head = document.createElement('template');
  const endHead = '<!--/fresh-head-->';
  const headAt = html.indexOf(endHead);
  if (headAt < 0) throw new TypeError('Unclosed Fresh head');
  head.innerHTML = html.slice('<!--fresh-head-->'.length, headAt);
  const payload = html.slice(headAt + endHead.length);
  const swaps: { target: Region; region: Region; fragment: DocumentFragment }[] = [];
  const names = new Set<string>();
  let depth = 0;
  let start = 0;
  let end = 0;
  let target: Region | undefined;
  for (
    const match of payload.matchAll(
      /<!--(?:fresh-partial:(?:replace|append|prepend):([^<>]+?)|\/fresh-partial)-->/g,
    )
  ) {
    if (match[1]) {
      if (depth++ === 0) {
        start = match.index;
        target = live.find((item) => item.name === match[1]);
      }
      continue;
    }
    if (--depth < 0) throw new TypeError('Unexpected partial end');
    if (depth) continue;
    end = match.index + match[0].length;
    const parent = target?.start.parentElement;
    if (!target || !parent) continue;
    const doc = head.content.ownerDocument;
    const context = doc.createElementNS(parent.namespaceURI, parent.localName);
    context.innerHTML = payload.slice(start, end);
    const fragment = doc.createDocumentFragment();
    fragment.append(...Array.from(context.childNodes));
    const { regions } = markers([fragment]);
    for (const { name } of regions) {
      if (names.has(name)) throw new TypeError('Duplicate partial: ' + name);
      names.add(name);
    }
    const region = regions.find((item) => item.depth === 0);
    if (region?.name !== target.name) throw new TypeError('Invalid partial target');
    swaps.push({ target, region, fragment });
  }
  if (depth) throw new TypeError('Unclosed partial');
  const trailer = document.createElement('template');
  trailer.innerHTML = payload.slice(end);
  const script = trailer.content.querySelector<HTMLScriptElement>(
    'script[type="module"][data-fresh-partial]:not([src])',
  );
  if (script && script.parentNode !== trailer.content) {
    throw new TypeError('Invalid partial module');
  }
  return { head, swaps, names, script };
}

export async function applyPartial(
  html: string,
  slots: Slots,
  signal: AbortSignal,
  current: (names: string[]) => boolean,
  validation?: HTMLFormElement,
): Promise<'applied' | 'stale' | 'missing'> {
  if (!html.startsWith('<!--fresh-head-->')) return 'missing';
  const { head, swaps, names, script } = parse(html, markers([document.body]).regions);
  if (!swaps.length) return 'missing';
  function active() {
    for (const { target, region } of swaps) {
      if (!target.start.isConnected || !target.end.isConnected) return false;
      if (region.mode !== 'replace') continue;
      const bounds = range(target);
      // Replacement also removes live nested regions omitted by the reply.
      for (const child of markers([target.start.parentNode!]).regions) {
        if (bounds.isPointInRange(child.start, 0)) names.add(child.name);
      }
    }
    return current([...names]);
  }
  if (!active()) return 'stale';
  const data = await revive(script, signal);
  if (!active()) return 'stale';
  if (validation) { for (const { fragment } of swaps) retainInputs(validation, fragment); }
  applyHead(head.content.children);
  for (const { target, region } of swaps) slots.swap(target, region, data);
  return 'applied';
}
