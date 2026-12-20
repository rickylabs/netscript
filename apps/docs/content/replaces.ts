import type { Page } from './page.ts';
import type { PassContext } from './site.ts';

/** A row of the coverage map: where the facts of a current page or section go. */
export interface CoverageRow {
  /** Path under `docs/site/`, with `#anchor` for a section. */
  readonly source: string;
  /** Number of the group that owns the row. */
  readonly group: number;
  readonly to?: 'page' | 'reference' | 'merged' | 'dropped';
  /** Address of the new page. */
  readonly target?: string;
  readonly reason?: string;
}

/** Add the current pages and sections that each page replaces. */
export function listReplacedPages(pages: readonly Page[], context: PassContext): readonly Page[] {
  return pages.map((page) => {
    const sources = context.coverage
      .filter((row) => row.target === (page.key ? `/${page.key}/` : '/'))
      .map((row) => row.source);
    const declared = page.frontMatter.replaces;
    if (declared) {
      const expected = new Set(sources);
      if (
        declared.length !== expected.size || declared.some((source) => !expected.delete(source))
      ) {
        context.problems.add(
          page.file,
          1,
          'List each source assigned to this page in coverage.json exactly once in "replaces".',
        );
      }
    }
    return { ...page, replaces: sources.map(currentAddress) };
  });
}

/** Address on the current site of a file under `docs/site/`. */
export function currentAddress(source: string): string {
  const [file, anchor] = source.split('#', 2);
  const path = file.replace(/\.(?:md|vto|page\.ts)$/, '').replace(/(^|\/)index$/, '$1');
  return `/${path}${path && !path.endsWith('/') ? '/' : ''}${anchor ? `#${anchor}` : ''}`;
}
