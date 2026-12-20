import { nameHeadings, type Page } from '../content/page.ts';
import type { Site } from '../content/site.ts';

/** Add generated pages after the written pages so search and navigation agree on their addresses. */
export function withReference(site: Site, generated: readonly Page[]): Site {
  const keys = new Set(site.pages.map((page) => page.key));
  for (const page of generated) {
    if (keys.has(page.key)) throw new Error('Two pages have the address /' + page.key + '/');
    keys.add(page.key);
    nameHeadings({ type: 'root', children: page.blocks.flatMap((block) => block.nodes) });
  }
  const contents = site.contents.map((section) => {
    if (section.title !== 'Reference') return section;
    const groups = new Map(section.groups.map((group) => [group.title, [...group.pages]]));
    for (const page of generated) {
      const name = page.key.split('/')[1];
      const title = page.key.startsWith('design-system/')
        ? 'Components'
        : page.frontMatter.type === 'command'
        ? 'CLI'
        : '@netscript/' + name;
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title)!.push({ key: page.key, title: page.frontMatter.title });
    }
    return { ...section, groups: Array.from(groups, ([title, pages]) => ({ title, pages })) };
  });
  return { ...site, contents, pages: [...site.pages, ...generated] };
}
