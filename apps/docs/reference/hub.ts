import type { ContentsGroup } from '../content/contents.ts';
import { pageAddress } from '../content/links.ts';
import type { Block, Page } from '../content/page.ts';
import { block, frontMatter, heading, link, paragraph, plain } from './pages.ts';

const SECTIONS = ['Core', 'Web, UI and charts', 'Plugins', 'AI and MCP'] as const;

function category(group: ContentsGroup): typeof SECTIONS[number] {
  const name = group.title.slice('@netscript/'.length);
  if (name === 'ai' || name === 'mcp' || name.startsWith('plugin-ai')) return 'AI and MCP';
  if (name === 'charts' || name.startsWith('fresh')) return 'Web, UI and charts';
  if (name === 'plugin' || name.startsWith('plugin-')) return 'Plugins';
  return 'Core';
}

/** Link to each final address, including written examples and the records beside them. */
export function referenceHub(
  groups: readonly ContentsGroup[],
  baseUrl: string,
  sourceUrl: string,
): Page {
  const packages = groups.filter(({ title }) => title.startsWith('@netscript/'));
  const byCategory = Object.groupBy(packages, category);
  const blocks: Block[] = [
    block('title', [heading(1, 'Reference')]),
    block('lede', [paragraph('Look up a package export, a CLI command or a Fresh UI component.')]),
  ];
  const links = (pages: ContentsGroup['pages']) => {
    blocks.push(block('body', [{
      type: 'list',
      children: pages.map(({ key, title }) => ({
        type: 'listItem',
        children: [paragraph(link(pageAddress(baseUrl, key), plain(title)))],
      })),
    }]));
  };
  for (const title of SECTIONS) {
    const section = byCategory[title];
    if (!section) continue;
    blocks.push(block('section', [heading(2, title)]));
    for (const group of section.sort((a, b) => a.title.localeCompare(b.title))) {
      blocks.push(block('subsection', [heading(3, group.title)]));
      links(group.pages.map(({ key, title }) => ({
        key,
        title: title.replace(group.title + '/', './'),
      })));
    }
  }
  // The reference reader skips unpublished packages. Bench runs from the checkout.
  blocks.push(
    block('section', [heading(2, 'Repository tools')]),
    block('body', [paragraph(
      link(sourceUrl + 'packages/bench/README.md', plain('@netscript/bench')),
      ' measures coding agents. Run it from the NetScript repository.',
    )]),
  );
  const commands = groups.find(({ title }) => title === 'CLI');
  if (commands) {
    blocks.push(block('section', [heading(2, 'CLI commands')]));
    const families = Object.groupBy(commands.pages, ({ key }) => key.split('/')[2].split('-')[0]);
    for (const family of Object.keys(families).sort()) {
      blocks.push(block('subsection', [heading(3, family)]));
      links(families[family]!.map(({ key, title }) => ({
        key,
        title: title.replace(/^netscript /, ''),
      })));
    }
  }
  const components = groups.find(({ title }) => title === 'Components');
  if (components) {
    blocks.push(block('section', [heading(2, 'Fresh UI components')]));
    const index = components.pages.find(({ key }) => key === 'design-system/components');
    const items = components.pages.filter((page) => page !== index);
    if (index) {
      blocks.push(block('body', [paragraph(
        'Browse ',
        link(pageAddress(baseUrl, index.key), plain('all Fresh UI components')),
        ' or open one directly.',
      )]));
    }
    if (items.length) links(items);
  }
  return {
    key: 'reference',
    file: 'apps/docs/reference/hub.ts',
    frontMatter: frontMatter(
      'reference',
      'Reference',
      'Browse NetScript packages, commands and components',
      'You need an import path, command options or component props',
      {},
    ),
    blocks,
    replaces: [],
  };
}
