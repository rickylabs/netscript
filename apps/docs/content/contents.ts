import type { Page } from './page.ts';
import type { PassContext } from './site.ts';

/** `docs/content/_data/contents.json`: the sections and groups in their order. */
export interface ContentsFile {
  readonly sections: readonly {
    readonly title: string;
    readonly groups: readonly { readonly title: string; readonly pages: readonly string[] }[];
  }[];
}

/** The sections of the header and the groups of their contents lists, with existing pages only. */
export interface ContentsSection {
  readonly title: string;
  readonly groups: readonly ContentsGroup[];
}

export interface ContentsGroup {
  readonly title: string;
  readonly pages: readonly { readonly key: string; readonly title: string }[];
}

/**
 * Join the order of the file with the titles of the pages.
 *
 * Each page is in one group and each entry is a page. Without both rules the site could have a page
 * that no list shows, or a link that leads nowhere.
 */
export function readContents(
  pages: readonly Page[],
  context: PassContext,
): readonly ContentsSection[] {
  const { problems, contents: { file, lineOf, value } } = context;
  const titles = new Map(pages.map(({ key, frontMatter }) => [key, frontMatter.title]));
  const listed = new Set<string>();
  const sections = value.sections.map((section) => ({
    title: section.title,
    groups: section.groups.map((group) => ({
      title: group.title,
      pages: group.pages.flatMap((key) => {
        const title = titles.get(key);
        if (title === undefined || listed.has(key)) {
          problems.add(
            file,
            lineOf(key),
            title === undefined
              ? `The page "${key}" has no Markdown file. Remove it, or correct its name.`
              : `The page "${key}" is in the list twice. Remove one of the entries.`,
          );
          return [];
        }
        listed.add(key);
        return [{ key, title }];
      }),
    })).filter(({ pages }) => pages.length > 0),
  }));
  for (const { key, file: page } of pages) {
    // The home page has no place in the list, because the logo leads to it.
    if (key === '' || listed.has(key)) continue;
    problems.add(page, 1, `The page is in no group. Add "${key}" to a group in ${file}.`);
  }
  return sections;
}

/** The section and the group of a page. */
export function findGroup(
  contents: readonly ContentsSection[],
  key: string | undefined,
): { section: ContentsSection; group: ContentsGroup } | undefined {
  return contents
    .flatMap((section) => section.groups.map((group) => ({ section, group })))
    .find(({ group }) => group.pages.some((page) => page.key === key));
}
