import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';

const VOID = new Set(['br', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr']);
const TAG = /<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi;

/** Explore, Benchmarks, the theme builder and the comparison of benchmarks bring their own columns. */
export function isWide(page: ManifestPage | undefined): boolean {
  return !page || page.logicalUrl === '/create/' ||
    page.logicalUrl === '/comparisons/benchmarks/';
}

/** The sections that a list of the page can link to. */
export function sectionsOf(page: ManifestPage | undefined): ManifestPage['headings'] {
  return page?.headings.filter(({ id, level }) => id && level > 1) ?? [];
}

/** The design system pages have one frame around the whole article. */
const FRAME = '<div class="ns-design">';

/** Put a row before the first section, outside of the block that holds the section. */
export function beforeSections(html: string, row: string): string {
  const heading = html.indexOf('<h2');
  if (heading < 0) return html;
  const from = html.includes(FRAME) ? html.indexOf(FRAME) + FRAME.length : 0;
  let depth = 0;
  let start = heading;
  for (const { 0: tag, 1: end, 2: name, index } of html.slice(from, heading).matchAll(TAG)) {
    if (VOID.has(name) || tag.endsWith('/>')) continue;
    if (end) depth--;
    else if (!depth++) start = from + index;
    if (!depth) start = heading;
  }
  return html.slice(0, start) + row + html.slice(start);
}
