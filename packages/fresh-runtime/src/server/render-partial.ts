// Adapted from @frsh/fresh dist/server/render.js. See THIRD_PARTY_NOTICES.md.
import type { ServerRenderContext } from './render-hooks.ts';
import { bootScript } from './serialization.ts';

/** Slice only outermost regions. Nested markers travel with their enclosing region. */
export function renderPartial(
  html: string,
  head: string,
  context: ServerRenderContext,
  assets?: Readonly<Record<string, string>>,
): string {
  const parts = [`<!--fresh-head-->${head}<!--/fresh-head-->`];
  let depth = 0;
  let start = 0;
  const markers = /<!--(fresh-partial:(?:replace|append|prepend):[^<>]+?|\/fresh-partial)-->/g;
  for (const match of html.matchAll(markers)) {
    if (match[1] === '/fresh-partial') {
      if (--depth === 0) parts.push(html.slice(start, match.index + match[0].length));
      if (depth < 0) throw new TypeError('Unexpected partial end marker');
    } else if (depth++ === 0) start = match.index;
  }
  if (depth || parts.length === 1) throw new TypeError('Missing partial boundary');
  parts.push(bootScript(context.fragments, assets, true));
  return parts.join('');
}
