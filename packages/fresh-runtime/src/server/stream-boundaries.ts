import { type ComponentChildren, h, type VNode } from 'preact';
import { Suspense } from 'preact/compat';
import { comment } from '../runtime/components.ts';
import type { BootData } from './serialization.ts';

function checkpoint(data: BootData): () => void {
  const { islands, events, signals } = data;
  const counts = [islands.length, events.length, signals.length];
  return () => {
    [islands.length, events.length, signals.length] = counts;
  };
}

// preact-render-to-string 6.8 catches a throw at the closest component but
// retries the entire Suspense boundary. Do not send its abandoned siblings
// twice, or send bindings from that attempt to the browser.
export class StreamBoundaries {
  #inner = new WeakSet<object>();
  #fallbacks = new Set<number>();
  #retryFailed?: () => void;

  // Preact reports a failed retry synchronously, without invoking its fallback again.
  failRetry(): void {
    this.#retryFailed?.();
  }

  wrap(vnode: VNode<{ fallback?: ComponentChildren }>, data: BootData): void {
    if (this.#inner.has(vnode)) return;
    const original = vnode.type;
    vnode.type = ({ children, fallback }) => {
      vnode.type = original;
      let rollback: () => void;
      let pending = false;
      let discard = false;
      let parent: (() => void) | undefined;
      const start = () => {
        rollback = checkpoint(data);
        discard = false;
        parent = this.#retryFailed;
        this.#retryFailed = pending
          ? () => {
            discard = true;
          }
          : undefined;
        return null;
      };
      const save = () => {
        // Another sibling may suspend in this same pass. Its rollback must
        // retain the bindings for the fallback Preact has already emitted.
        rollback = checkpoint(data);
        return null;
      };
      const display = () => {
        rollback();
        discard = true;
        if (pending) return null;
        pending = true;
        this.#fallbacks.add(id);
        return [fallback, h(save, null)];
      };
      const finish = () => {
        this.#retryFailed = parent;
        if (discard) rollback();
        return null;
      };
      // Keep Preact's closest component catch inside the bookends even when
      // the direct child throws before returning its first vnode.
      const content = () => children;
      const inner = h(
        Suspense,
        { fallback: h(display, null) },
        h(start, null),
        h(content, null),
        h(finish, null),
      );
      this.#inner.add(inner);
      // Preact writes __v as the target of the $s marker and preact-island.
      const id = (inner as typeof inner & { __v: number }).__v;
      return [comment('fresh-boundary:' + id), inner, comment('/fresh-boundary:' + id)];
    };
  }

  extract(html: string): string {
    if (!html.includes('<!--fresh-boundary:')) return html;
    for (const id of this.#fallbacks) {
      const start = html.indexOf(`<!--fresh-boundary:${id}-->`);
      if (start === -1) continue;
      const end = html.indexOf(`<!--/fresh-boundary:${id}-->`, start);
      const target = html.indexOf(`<!--$s:${id}-->`, start);
      const first = target === -1 ? html.indexOf(`<!--$s!:${id}-->`, start) : target;
      const close = `<!--/$s:${id}-->`;
      const last = html.indexOf(close, first);
      if (first < start || last < first || end < last) {
        throw new TypeError('Invalid Suspense boundary');
      }
      html = html.slice(0, start) + html.slice(first, last + close.length) + html.slice(end);
      this.#fallbacks.delete(id);
    }
    return html.replace(/<!--\/?fresh-boundary:\d+-->/g, '');
  }
}
