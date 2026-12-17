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

const META_START = '<!--fresh-meta:';
const META_END = '<!--/fresh-meta-->';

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
    if (this.#items.length === 0) return { html, head: '' };
    let pos = html.indexOf(META_START);
    if (pos === -1) return { html, head: '' };
    const defaults = new Map<string, string>();
    const entries = new Map<string, string>();
    let out = '';
    let cursor = 0;
    while (pos !== -1) {
      const idStart = pos + META_START.length;
      const idEnd = html.indexOf('-->', idStart);
      if (idEnd === -1) break;
      const idStr = html.slice(idStart, idEnd);
      let digits = idStr.length > 0;
      for (let i = 0; i < idStr.length; i++) {
        const c = idStr.charCodeAt(i);
        if (c < 48 || c > 57) {
          digits = false;
          break;
        }
      }
      const closePos = digits ? html.indexOf(META_END, idEnd + 3) : -1;
      if (!digits || closePos === -1) {
        pos = html.indexOf(META_START, idStart);
        continue;
      }
      const item = this.#items[Number(idStr)];
      if (!item) {
        pos = html.indexOf(META_START, closePos + META_END.length);
        continue;
      }
      const content = html.slice(idEnd + 3, closePos);
      if (!item.shell) entries.set(item.key, content);
      else if (!partial) defaults.set(item.key, content);
      out += html.slice(cursor, pos);
      cursor = closePos + META_END.length;
      pos = html.indexOf(META_START, cursor);
    }
    if (cursor > 0) html = out + html.slice(cursor);
    for (const [key, content] of entries) defaults.set(key, content);
    let head = '';
    for (const value of defaults.values()) head += value;
    return { html, head };
  }
}
