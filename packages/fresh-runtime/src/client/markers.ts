// Adapted from @frsh/fresh dist/client/markers.js. See THIRD_PARTY_NOTICES.md.
export interface Bounds {
  start: Comment;
  end: Comment;
}
export interface Region extends Bounds {
  name: string;
  mode: 'replace' | 'append' | 'prepend';
  depth: number;
}
export interface Binding extends Bounds {
  kind: 'signal' | 'island';
  index: number;
  key?: string;
}

export function range({ start, end }: Bounds): Range {
  const range = document.createRange();
  range.setStartAfter(start);
  range.setEndBefore(end);
  return range;
}

export function markers(nodes: readonly Node[]): { regions: Region[]; bindings: Binding[] } {
  const regions: Region[] = [];
  const bindings: Binding[] = [];
  const stack: Comment[] = [];
  let depth = 0;
  const names = new Set<string>();
  function visit(node: Node) {
    if (node.nodeType !== Node.COMMENT_NODE) return;
    const marker = node as Comment;
    if (/^fresh-(?:partial|island|signal):/.test(marker.data)) {
      stack.push(marker);
      if (marker.data.startsWith('fresh-partial:')) depth++;
      return;
    }
    if (!/^\/fresh-(partial|island|signal)$/.test(marker.data)) return;
    const start = stack.pop();
    if (
      !start || start.parentNode !== marker.parentNode ||
      !start.data.startsWith(marker.data.slice(1) + ':')
    ) throw new TypeError('Invalid Fresh marker pair');
    const partial = /^fresh-partial:(replace|append|prepend):(.+)$/.exec(start.data);
    if (partial) {
      const [, mode, name] = partial;
      if (names.has(name)) throw new TypeError('Duplicate partial: ' + name);
      names.add(name);
      regions.push({ start, end: marker, name, mode: mode as Region['mode'], depth: --depth });
      return;
    }
    const binding = /^fresh-(island|signal):(\d+)(?::(.*))?$/.exec(start.data);
    if (!binding) throw new TypeError('Invalid Fresh binding');
    bindings.push({
      start,
      end: marker,
      kind: binding[1] as Binding['kind'],
      index: Number(binding[2]),
      key: binding[3],
    });
  }
  for (const node of nodes) {
    visit(node);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_COMMENT);
    for (let child = walker.nextNode(); child; child = walker.nextNode()) visit(child);
  }
  if (stack.length) throw new TypeError('Unclosed Fresh marker');
  return { regions, bindings };
}
