// Adapted from @frsh/fresh dist/client/islands.js. See THIRD_PARTY_NOTICES.md.
import { type ContainerNode, h, hydrate, render } from 'preact';
import type { Binding } from './markers.ts';
import type { PageContent } from '../domain/types.ts';

/** A single server-rendered island in document order. */
export interface IslandStateEntry {
  /** Client component exported by the island entry. */
  Component: (props: Record<string, unknown>) => PageContent;
  /** Serialized public props. */
  props: Record<string, unknown>;
}

/** Limit Preact's mutations to siblings between two SSR comment markers. */
export function mountIsland(marker: Binding, entry: IslandStateEntry): {
  marker: Binding;
  Component: IslandStateEntry['Component'];
  update: (props: IslandStateEntry['props']) => void;
  unmount: () => void;
} {
  const { start, end } = marker;
  const parent = start.parentNode;
  if (!parent || end.parentNode !== parent) throw new TypeError('Split island boundary');
  const fragment: ContainerNode & { readonly namespaceURI: string | null } = {
    get namespaceURI() {
      return start.parentElement?.namespaceURI ?? null;
    },
    nodeType: 1,
    get parentNode() {
      return start.parentNode!;
    },
    get firstChild() {
      return start.nextSibling === end ? null : start.nextSibling;
    },
    get childNodes() {
      const nodes: Node[] = [];
      for (let item = start.nextSibling; item && item !== end; item = item.nextSibling) {
        nodes.push(item);
      }
      return nodes;
    },
    insertBefore(node: Node, child: Node | null) {
      return start.parentNode!.insertBefore(node, child ?? end);
    },
    appendChild(node: Node) {
      return start.parentNode!.insertBefore(node, end);
    },
    removeChild(node: Node) {
      return start.parentNode!.removeChild(node);
    },
  };
  hydrate(h(entry.Component, entry.props), fragment);
  return {
    marker,
    Component: entry.Component,
    update: (props) => render(h(entry.Component, props), fragment),
    unmount: () => render(null, fragment),
  };
}
