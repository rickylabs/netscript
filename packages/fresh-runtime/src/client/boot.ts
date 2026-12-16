// Marker protocol adapted from @frsh/fresh dist/client/islands.js. See THIRD_PARTY_NOTICES.md.
import { reconcileHead } from './head.ts';
import { type IslandStateEntry, mountIsland } from './islands.ts';
import { bindProperty, type Signal } from './signals.ts';

/** Values reconstructed by the server's inline module. */
export interface BootState {
  /** Top-level island components and public props. */
  islands: readonly IslandStateEntry[];
  /** Reactive bindings indexed by signal markers. */
  signals: readonly Signal<unknown>[];
  /** Event groups indexed by f-eh attributes. */
  events: readonly (readonly { event: string; handler: (event: Event) => void }[])[];
}

/** Mount islands and connect server-rendered bindings. Return a disposer for DOM subscriptions. */
export function boot(data: BootState, root: ParentNode = document): () => void {
  reconcileHead(root);
  const dispose: (() => void)[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const markers: Comment[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Comment && /^\/?fresh-(island|signal)\b/.test(node.data)) {
      markers.push(node);
    }
  }
  for (let i = 0; i < markers.length; i += 2) {
    const start = markers[i];
    const end = markers[i + 1];
    const match = /^fresh-(island|signal):(\d+)(?::.*)?$/.exec(start.data);
    if (
      !match || !end || end.data !== '/fresh-' + match[1] || start.parentNode !== end.parentNode
    ) {
      throw new TypeError('Invalid Fresh marker pair');
    }
    const index = Number(match[2]);
    if (match[1] === 'island') mountIsland(start, end, data.islands[index]);
    else {
      const range = document.createRange();
      range.setStartAfter(start);
      range.setEndBefore(end);
      range.deleteContents();
      const text = document.createTextNode('');
      end.before(text);
      dispose.push(data.signals[index].subscribe((value) => {
        text.data = String(value ?? '');
      }));
    }
  }
  for (const el of root.querySelectorAll('[f-eh],[f-s]')) {
    const id = el.getAttribute('f-eh');
    if (id !== null) {
      for (const { event, handler } of data.events[Number(id)]) {
        const type = event.slice(2).toLowerCase();
        el.addEventListener(type, handler);
        dispose.push(() => el.removeEventListener(type, handler));
      }
    }
    const refs = el.getAttribute('f-s');
    if (refs) {
      for (const [key, index] of Object.entries<number>(JSON.parse(refs))) {
        dispose.push(bindProperty(el, key, data.signals[index]));
      }
    }
  }
  return () => {
    for (const stop of dispose.splice(0)) stop();
  };
}
