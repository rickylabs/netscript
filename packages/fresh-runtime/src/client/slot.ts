// Keyed island retention adapted from @frsh/fresh dist/client/partials.js. See THIRD_PARTY_NOTICES.md.
import type { BootState } from './boot.ts';
import { mountIsland } from './islands.ts';
import { type Binding, markers, range, type Region } from './markers.ts';
import { bindProperty } from './signals.ts';

/** A boot owns its subscriptions and mounted Preact roots, including those added by swaps. */
export class Slots {
  #cleanup = new Map<Node, () => void>();
  #islands = new WeakMap<Comment, ReturnType<typeof mountIsland>>();

  bind(nodes: readonly Node[], data: BootState): void {
    for (const marker of markers(nodes).bindings) {
      const { start, end, index } = marker;
      if (this.#cleanup.has(start)) continue;
      if (marker.kind === 'island') {
        const island = mountIsland(marker, data.islands[index]);
        this.#islands.set(start, island);
        this.#cleanup.set(start, island.unmount);
      } else {
        range(marker).deleteContents();
        const text = document.createTextNode('');
        end.before(text);
        this.#cleanup.set(
          start,
          data.signals[index].subscribe((value) => {
            text.data = String(value ?? '');
          }),
        );
      }
    }
    for (const node of nodes) {
      if (
        !(node instanceof Element || node instanceof Document || node instanceof DocumentFragment)
      ) continue;
      if (node instanceof Element && node.matches('[f-eh],[f-s]')) this.#bindElement(node, data);
      for (const el of node.querySelectorAll('[f-eh],[f-s]')) this.#bindElement(el, data);
    }
  }

  #bindElement(el: Element, data: BootState) {
    if (this.#cleanup.has(el)) return;
    const stops: (() => void)[] = [];
    this.#cleanup.set(el, () => stops.forEach((stop) => stop()));
    const id = el.getAttribute('f-eh');
    if (id !== null) {
      for (const { event, handler } of data.events[Number(id)]) {
        const type = event.slice(2).toLowerCase();
        el.addEventListener(type, handler);
        stops.push(() => el.removeEventListener(type, handler));
      }
    }
    const refs = el.getAttribute('f-s');
    if (refs) {
      for (const [key, index] of Object.entries<number>(JSON.parse(refs))) {
        stops.push(bindProperty(el, key, data.signals[index]));
      }
    }
  }

  #keep(target: Region, fragment: DocumentFragment, data: BootState) {
    const updates: (() => void)[] = [];
    const live = range(target);
    const old = new Map<string, Binding>();
    for (const [node] of this.#cleanup) {
      if (!(node instanceof Comment) || !this.#islands.has(node) || !live.intersectsNode(node)) {
        continue;
      }
      const key = this.#islands.get(node)!.marker.key;
      if (key !== undefined) old.set(key, this.#islands.get(node)!.marker);
    }
    for (const next of markers([fragment]).bindings) {
      if (next.kind !== 'island' || next.key === undefined) continue;
      const prev = old.get(next.key);
      if (!prev) continue;
      const island = this.#islands.get(prev.start)!;
      const entry = data.islands[next.index];
      if (island.Component !== entry.Component) continue;
      old.delete(next.key);
      const kept = range(prev);
      kept.setStartBefore(prev.start);
      kept.setEndAfter(prev.end);
      range(next).deleteContents();
      next.start.replaceWith(kept.extractContents());
      next.end.remove();
      updates.push(() => island.update(entry.props));
    }
    return updates;
  }

  swap(target: Region, incoming: Region, data: BootState): void {
    const fragment = range(incoming).extractContents();
    let updates: (() => void)[] = [];
    if (incoming.mode === 'replace') {
      updates = this.#keep(target, fragment, data);
      this.dispose(range(target));
      range(target).deleteContents();
    }
    const nodes = Array.from(fragment.childNodes);
    if (incoming.mode === 'prepend') target.start.after(fragment);
    else target.end.before(fragment);
    // Layout effects must see the new parent and a connected root.
    for (const update of updates) update();
    this.bind(nodes, data);
  }

  dispose(bounds?: Range): void {
    for (const [node, stop] of this.#cleanup) {
      // Ranges between sibling markers also intersect every ancestor. Only
      // descendants being removed have their own start inside these bounds.
      if (bounds && !bounds.isPointInRange(node, 0)) continue;
      stop();
      this.#cleanup.delete(node);
    }
  }
}
