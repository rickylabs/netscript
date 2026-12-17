// Adapted from @frsh/fresh dist/client/head-dedupe.js. See THIRD_PARTY_NOTICES.md.
function identity(node: Element): string | undefined {
  const tag = node.localName;
  if (tag === 'title' || tag === 'base') return tag;
  if (node.id) return 'id:' + node.id;
  if (tag === 'meta') {
    const attr = node.getAttribute('name') ?? node.getAttribute('property') ??
      node.getAttribute('http-equiv');
    if (attr) return 'meta:' + attr;
    if (node.hasAttribute('charset')) return 'charset';
  }
  if (tag === 'link') {
    const rel = node.getAttribute('rel');
    if (rel === 'canonical' || rel === 'manifest') return rel;
    return 'link:' + rel + ':' + node.getAttribute('href');
  }
  return undefined;
}

/** Apply only contributions in this delta. Keep unrelated shell styles and metadata. */
export function applyHead(nodes: Iterable<Element>): void {
  for (const node of Array.from(nodes)) {
    const key = identity(node);
    const matches = Array.from(document.head.children).filter((old) =>
      key ? identity(old) === key : old.isEqualNode(node)
    );
    const [first, ...duplicates] = matches;
    for (const other of duplicates) other.remove();
    if (!first) document.head.append(node);
    else if (!first.isEqualNode(node)) first.replaceWith(node);
  }
}

export function reconcileHead(root: ParentNode): void {
  for (const template of root.querySelectorAll<HTMLTemplateElement>('template[data-fresh-head]')) {
    applyHead(template.content.children);
    template.remove();
  }
}
