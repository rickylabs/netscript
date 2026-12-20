import { nameHeadings, type Page } from '../content/page.ts';
import type { Site } from '../content/site.ts';
import { referenceHub } from './hub.ts';

/** Add generated pages after the written pages so search and navigation agree on their addresses. */
export function withReference(site: Site, generated: readonly Page[], sourceUrl: string): Site {
  const section = site.contents.find(({ title }) => title === 'Reference');
  if (!section) {
    throw new Error(
      'The contents list has no Reference section. Add one to docs/content/_data/contents.json.',
    );
  }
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
  const entries = Array.from(groups, ([title, pages]) => ({ title, pages }));
  const hub = referenceHub(entries, site.baseUrl, sourceUrl);
  const index = { title: 'All reference', pages: [{ key: hub.key, title: hub.frontMatter.title }] };
  const contents = site.contents.map((item) =>
    item === section ? { ...section, groups: [index, ...entries] } : item
  );
  const keys = new Set(site.pages.map((page) => page.key));
  for (const page of [hub, ...generated]) {
    if (keys.has(page.key)) throw new Error('Two pages have the address /' + page.key + '/');
    keys.add(page.key);
    nameHeadings({ type: 'root', children: page.blocks.flatMap((block) => block.nodes) });
  }
  return { ...site, contents, pages: [...site.pages, hub, ...generated] };
}
