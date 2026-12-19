import { dirname, join } from '@std/path/posix';
import { lineOf, type Page, visit } from './page.ts';
import type { PassContext } from './site.ts';

/**
 * Resolve the links between pages.
 *
 * A link names a page by its address, such as `/guides/ui/change-the-theme/`, or by the path of its
 * Markdown file. A planned page has no Markdown file yet, and its links lead to the current site.
 */
export function resolveLinks(pages: readonly Page[], context: PassContext): readonly Page[] {
  const keys = new Set(pages.map((page) => page.key));
  for (const key of Object.keys(context.planned)) {
    if (keys.has(key)) {
      context.problems.add(
        context.plannedFile,
        context.plannedLine(key),
        `The planned page "${key}" has a Markdown file now. Remove its entry here.`,
      );
    }
  }
  for (const page of pages) {
    for (const { nodes } of page.blocks) {
      visit(nodes, (node) => {
        if (node.type !== 'link' || /^(?:#|https?:|mailto:)/.test(node.url)) return;
        const [target, anchor] = node.url.split('#', 2);
        const key = pageKey(target, page.key);
        const planned = context.planned[key];
        if (!keys.has(key) && planned === undefined) {
          context.problems.add(
            page.file,
            lineOf(node),
            `The link "${node.url}" leads to no page. Correct it, or add the page to ` +
              `${context.plannedFile}.`,
          );
          return;
        }
        const address = keys.has(key)
          ? pageAddress(context.baseUrl, key)
          : new URL(planned.slice(1), context.currentSiteUrl).href;
        node.url = anchor && keys.has(key) ? `${address}#${anchor}` : address;
      });
    }
  }
  return pages;
}

/** Path of a page on the host, with the base path of this site. */
export function pageAddress(baseUrl: string, key: string): string {
  return new URL(key ? `${key}/` : '', baseUrl).pathname;
}

/** Key of the page that `target` names in a link from the page `from`. */
function pageKey(target: string, from: string): string {
  const path = target.endsWith('.md') && !target.startsWith('/')
    ? join(dirname(from), target.slice(0, -'.md'.length))
    : target;
  return path.replace(/^\/|\/$/g, '');
}
