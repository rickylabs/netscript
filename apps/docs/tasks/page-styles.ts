/**
 * The styles of the parts that only some pages have.
 *
 * Every page loads one file of styles. The styles of a drawing or of the home page stand in the
 * pages that need them, so that the others do not load them.
 */
import { fromFileUrl, join } from '@std/path';
import { type Page, visit } from '../content/page.ts';

const PARTS = fromFileUrl(new URL('../assets/parts', import.meta.url));

/** The styles of the registry for the list of files. */
export const FILE_TREE: string = fromFileUrl(
  new URL('../../../packages/fresh-ui/registry/components/ui/file-tree.css', import.meta.url),
);

/** The files that a page needs, in their order. A name is a file in `assets/parts/`. */
export function partsOf(page: Page): readonly string[] {
  const drawings = new Set<string>();
  const parts = new Set<string>();
  for (const block of page.blocks) {
    const { part } = block;
    for (const name of Object.keys(part ?? {})) parts.add(name);
    if (part && 'drawing' in part) drawings.add(part.drawing.name);
    visit(block.nodes, (node) => {
      const code = node.type === 'code' ? node.data?.block : undefined;
      if (code?.type === 'changes' || code?.type === 'cases') parts.add('versions');
      if (code && code.type !== 'check' && code.cards.length > 0) parts.add('code-types');
    });
  }
  const isHome = page.frontMatter.type === 'home';
  const needed: readonly (readonly [file: string, needed: boolean])[] = [
    ['button', isHome || drawings.has('order')],
    [FILE_TREE, parts.has('tree')],
    ['tree', parts.has('tree')],
    ['recovery', parts.has('recovery')],
    ['code-types', !isHome && (Boolean(page.types) || parts.has('code-types'))],
    ['versions', parts.has('versions')],
    ['choices', parts.has('choices')],
    ['facts', parts.has('facts')],
    ['order', drawings.has('order')],
    ['drawing', ['crash', 'placement', 'benchmark'].some((name) => drawings.has(name))],
    ['architecture', page.key === 'architecture' || page.key.startsWith('architecture/')],
    ['home', isHome],
    ['../explorer', page.key === 'explore'],
    ['guides', page.key === 'guides' || page.blocks.some((b) => Boolean(b.notes['system-path']))],
    ['guide-runtime', page.blocks.some((b) => Boolean(b.notes.runtime))],
    ['guide-index', page.key === 'guides'],
    ['reference-hub', page.key === 'reference'],
  ];
  return needed.flatMap(([file, needed]) => needed ? [file] : []);
}

/** The styles that stand in each page, by the key of the page. */
export async function readPageStyles(
  pages: readonly Page[],
): Promise<Readonly<Record<string, string>>> {
  const read = async (file: string) =>
    shorten(await Deno.readTextFile(file === FILE_TREE ? file : join(PARTS, `${file}.css`)));
  const styles = await Promise.all(
    pages.map(async (page) =>
      [page.key, (await Promise.all(partsOf(page).map(read))).join('')] as const
    ),
  );
  // The common file comes later in the page. Inside `:root`, these rules are stronger than its rules.
  return Object.fromEntries(
    styles.flatMap(([key, css]) => css === '' ? [] : [[key, `:root{${css}}`]]),
  );
}

/** Leave out the comments and the space that a browser does not need. */
export function shorten(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/ ?([{};,]) ?/g, '$1')
    .replace(/([;{])([a-z-]+): /g, '$1$2:').replace(/ > /g, '>').replaceAll(';}', '}').trim();
}
