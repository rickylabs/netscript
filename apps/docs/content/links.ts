import { dirname, join, relative } from '@std/path/posix';
import { lineOf, type Page, visit } from './page.ts';
import type { PassContext } from './site.ts';

/** Generated destinations that authored pages can link to before the reference is assembled. */
export const GENERATED_KEYS: ReadonlySet<string> = new Set(['create', 'reference']);

/**
 * Resolve the links between pages.
 *
 * A link names a page by its address, such as `/guides/ui/change-the-theme/`, or by the path of its
 * Markdown file. A planned page has no Markdown file yet, and its links lead to the current site.
 */
export function resolveLinks(
  pages: readonly Page[],
  context: Omit<PassContext, 'repoRoot' | 'version' | 'codeCheck' | 'contents' | 'coverage'>,
): readonly Page[] {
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
        const key = target.endsWith('.md') && !target.startsWith('/')
          ? pageKey(join(dirname(relative(context.contentDir, page.file)), target))
          : pageKey(target);
        const local = keys.has(key) || context.generatedKeys?.has(key);
        const planned = context.planned[key];
        if (!local && planned === undefined) {
          context.problems.add(
            page.file,
            lineOf(node),
            `The link "${node.url}" leads to no page. Correct it, or add the page to ` +
              `${context.plannedFile}.`,
          );
          return;
        }
        const address = local
          ? pageAddress(context.baseUrl, key)
          : new URL(planned.slice(1), context.currentSiteUrl).href;
        node.url = anchor ? `${address}#${anchor}` : address;
        node.data = { ...node.data, key } as typeof node.data;
      });
    }
  }
  return pages;
}

/** Path of a page on the host, with the base path of this site. */
export function pageAddress(baseUrl: string, key: string): string {
  return new URL(key ? `${key}/` : '', baseUrl).pathname;
}

/** Address of the types that the code of a page loads when the reader opens them. */
export function typesAddress(baseUrl: string, key: string): string {
  return new URL(`types/${key || 'index'}.json`, baseUrl).pathname;
}

/** Key of a page, from its address or from the path of its Markdown file in the content folder. */
export function pageKey(path: string): string {
  return path.replace(/^\/|\/$/g, '').replace(/\.md$/, '').replace(/(^|\/)index$/, '');
}
