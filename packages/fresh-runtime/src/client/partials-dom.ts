// Partial payload protocol adapted from @frsh/fresh dist/client/partials.js. See THIRD_PARTY_NOTICES.md.
import type { BootState } from './boot.ts';
import { applyHead } from './head.ts';
import { markers } from './markers.ts';
import type { Slots } from './slot.ts';

const empty: BootState = { islands: [], events: [], signals: [] };

// Only an explicitly marked module from the same-origin partial protocol can run.
// Static module imports preserve identity with the original island constructors.
function revive(script: HTMLScriptElement | null, signal: AbortSignal): Promise<BootState> {
  if (!script) return Promise.resolve(empty);
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const name = crypto.randomUUID();
    const module = document.createElement('script');
    const cleanup = () => {
      document.removeEventListener(name, receive);
      signal.removeEventListener('abort', stop);
      module.onload = null;
      module.onerror = null;
      module.remove();
    };
    function receive(event: Event) {
      cleanup();
      resolve((event as CustomEvent<BootState>).detail);
    }
    function stop() {
      cleanup();
      reject(signal.reason ?? new TypeError('Invalid partial module'));
    }
    document.addEventListener(name, receive, { once: true });
    signal.addEventListener('abort', stop, { once: true });
    module.type = 'module';
    // A module that loads without invoking the hand-off is also invalid.
    module.onload = stop;
    module.onerror = stop;
    module.textContent = script.textContent + '\ndocument.dispatchEvent(new CustomEvent(' +
      JSON.stringify(name) + ',{detail:data}));';
    document.head.append(module);
  });
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

// Keep values edited even after submit, without replacing server-owned hidden fields.
function retainInputs(form: HTMLFormElement, fragment: DocumentFragment) {
  const candidates = Array.from(fragment.querySelectorAll('form'));
  const next = candidates.find((f) => form.id ? f.id === form.id : f.action === form.action);
  if (!next) return;
  const fields = (scope: Element) =>
    Array.from(scope.querySelectorAll<Field>('input[name],textarea[name],select[name]'));
  const incoming = fields(next);
  for (const field of fields(form)) {
    if (['hidden', 'file', 'submit', 'password'].includes(field.type)) continue;
    const i = incoming.findIndex((el) => el.name === field.name && el.type === field.type);
    if (i === -1) continue;
    const [match] = incoming.splice(i, 1);
    if (
      field instanceof HTMLInputElement && match instanceof HTMLInputElement &&
      ['checkbox', 'radio'].includes(field.type)
    ) {
      match.checked = field.checked;
    } else match.value = field.value;
  }
}

export async function applyPartial(
  html: string,
  slots: Slots,
  signal: AbortSignal,
  current: (names: string[]) => boolean,
  validation?: HTMLFormElement,
): Promise<'applied' | 'stale' | 'missing'> {
  if (!html.startsWith('<!--fresh-head-->')) return 'missing';
  const template = document.createElement('template');
  template.innerHTML = html;
  const fragment = template.content;
  const incoming = markers([fragment]).regions;
  const names = incoming.map((r) => r.name);
  if (!current(names)) return 'stale';
  const data = await revive(
    fragment.querySelector('script[type="module"][data-fresh-partial]'),
    signal,
  );
  if (!current(names)) return 'stale';
  const live = markers([document.body]).regions;
  const swaps = incoming.filter((r) => r.depth === 0).flatMap((region) => {
    const target = live.find((item) => item.name === region.name);
    return target ? [{ target, region }] : [];
  });
  if (!swaps.length) return 'missing';
  if (validation) retainInputs(validation, fragment);
  const head: Element[] = [];
  for (const node of fragment.childNodes) {
    if (node.nodeType === Node.COMMENT_NODE && node.nodeValue === '/fresh-head') break;
    if (node instanceof Element) head.push(node);
  }
  applyHead(head);
  for (const { target, region } of swaps) slots.swap(target, region, data);
  return 'applied';
}
