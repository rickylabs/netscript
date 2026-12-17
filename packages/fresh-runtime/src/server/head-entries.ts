// Adapted from @frsh/fresh dist/client/head-dedupe.js. See THIRD_PARTY_NOTICES.md.
import { Fragment, h, type VNode } from 'preact';
import { comment } from '../runtime/components.ts';

// Match the browser's metadata identities on the actual host node, including
// when a component or provider sits between <Head> and that node.
function identity(tag: string, vnode: VNode): string | undefined {
  if (tag === 'title' || tag === 'base') return tag;
  const props = vnode.props as Record<string, unknown>;
  if (props.id) return 'id:' + props.id;
  if (tag === 'meta') {
    const name = props.name ?? props.property ?? props['http-equiv'] ?? props.httpEquiv;
    if (name) return 'meta:' + name;
    if (props.charset != null || props.charSet != null) return 'charset';
  }
  if (tag === 'link') {
    if (props.rel === 'canonical' || props.rel === 'manifest') return props.rel;
    return 'link:' + (props.rel ?? null) + ':' + (props.href ?? null);
  }
  if (vnode.key != null) return 'key:' + vnode.key;
  return undefined;
}

export class HeadEntries {
  #items: { key: string; shell: boolean }[] = [];

  // Annotate the already-rendered document rather than invoking components
  // again or parsing HTML attributes out of escaped markup.
  mark(vnode: VNode, tag: string, shell: boolean): void {
    const index = this.#items.length;
    this.#items.push({ key: identity(tag, vnode) ?? 'item:' + index, shell });
    vnode.type = (props) => {
      vnode.type = tag;
      return h(
        Fragment,
        null,
        comment('fresh-meta:' + index),
        h(tag, props),
        comment('/fresh-meta'),
      );
    };
  }

  extract(html: string, partial: boolean): { html: string; head: string } {
    const defaults = new Map<string, string>();
    const entries = new Map<string, string>();
    html = html.replace(
      /<!--fresh-meta:(\d+)-->([\s\S]*?)<!--\/fresh-meta-->/g,
      (raw, id, content) => {
        const item = this.#items[Number(id)];
        if (!item) return raw;
        if (!item.shell) entries.set(item.key, content);
        else if (!partial) defaults.set(item.key, content);
        return '';
      },
    );
    for (const [key, content] of entries) defaults.set(key, content);
    return { html, head: [...defaults.values()].join('') };
  }
}
