// Adapted from @frsh/fresh dist/client/islands.js. See THIRD_PARTY_NOTICES.md.
import { type ContainerNode, h, hydrate } from 'preact';
import type { PageContent } from '../domain/types.ts';

/** A single server-rendered island in document order. */
export interface IslandStateEntry {
  /** Client component exported by the island entry. */
  Component: (props: Record<string, unknown>) => PageContent;
  /** Serialized public props. */
  props: Record<string, unknown>;
}

/** Limit Preact's mutations to siblings between two SSR comment markers. */
export function mountIsland(start: Comment, end: Comment, entry: IslandStateEntry): void {
  const parent = start.parentNode;
  if (!parent || end.parentNode !== parent) throw new TypeError('Split island boundary');
  const fragment: ContainerNode = {
    nodeType: 1,
    parentNode: parent,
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
      return parent.insertBefore(node, child ?? end);
    },
    appendChild(node: Node) {
      return parent.insertBefore(node, end);
    },
    removeChild(node: Node) {
      return parent.removeChild(node);
    },
  };
  hydrate(h(entry.Component, entry.props), fragment);
}
