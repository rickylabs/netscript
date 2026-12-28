/**
 * Draws the diagrams of the documentation from their Mermaid sources.
 *
 * The build of the site only reads committed files. This task writes them, and with `--check` it
 * fails when one of them is not what its source gives:
 *
 * - `figures/<name>.html`: what a page shows, for each width.
 * - `../assets/diagrams/<name>.svg`: the picture on its own, for Markdown copies.
 * - `../assets/diagrams/<name>.json`: what the full screen loads.
 */
import { parse } from '../../../apps/docs/content/diagrams/mod.ts';
import { figureHtml } from '../../../apps/docs/content/diagrams/view/figure.ts';
import { pictureSvg } from '../../../apps/docs/content/diagrams/view/picture.ts';
import { figureData } from '../../../apps/docs/content/diagrams/view/viewer-data.ts';
import { paletteFor } from '../../../apps/docs/tasks/palette.ts';

const HERE = new URL('./', import.meta.url);
const FIGURES = new URL('./figures/', import.meta.url);
const ASSETS = new URL('../assets/diagrams/', import.meta.url);

async function namesIn(folder: URL, extension: string): Promise<string[]> {
  const names: string[] = [];
  for await (const { name } of Deno.readDir(folder)) {
    if (name.endsWith(extension)) names.push(name.slice(0, -extension.length));
  }
  return names.sort();
}

/** The files of one diagram, by their address. */
async function filesOf(name: string, css: string): Promise<Map<string, string>> {
  const diagram = parse(await Deno.readTextFile(new URL(`${name}.mmd`, HERE)));
  if (!diagram.name) throw new Error(`${name}.mmd has no accTitle.`);
  const palette = paletteFor(css);
  return new Map([
    [new URL(`${name}.html`, FIGURES).href, `${await figureHtml(diagram)}\n`],
    [new URL(`${name}.svg`, ASSETS).href, await pictureSvg(diagram, css, palette)],
    [new URL(`${name}.json`, ASSETS).href, `${JSON.stringify(await figureData(diagram))}\n`],
  ]);
}

const committed = (address: string): Promise<string | undefined> =>
  Deno.readTextFile(new URL(address)).catch(() => undefined);

/** Files that no source gives. */
async function strays(sources: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (
    const [folder, extension] of [[FIGURES, '.html'], [ASSETS, '.svg'], [ASSETS, '.json']] as const
  ) {
    for (const name of await namesIn(folder, extension)) {
      if (!sources.includes(name)) found.push(new URL(name + extension, folder).href);
    }
  }
  return found;
}

/** The files that are not what the sources give. `write` puts them right. */
export async function findDrift(write = false): Promise<string[]> {
  const css = await shapeStyles();
  const sources = await namesIn(HERE, '.mmd');
  const wrong = await strays(sources);
  for (const name of sources) {
    for (const [address, content] of await filesOf(name, css)) {
      if (await committed(address) === content) continue;
      if (write) await Deno.writeTextFile(new URL(address), content);
      else wrong.push(address);
    }
  }
  return wrong;
}

/** The rules of the shapes, small enough to stand in every picture. */
async function shapeStyles(): Promise<string> {
  const css = await Deno.readTextFile(new URL('../styles/diagram.css', import.meta.url));
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1').replace(/:\s+/g, ':').replaceAll(';}', '}')
    .replaceAll('--ns-bg', '--canvas').trim();
}

if (import.meta.main) {
  const wrong = await findDrift(!Deno.args.includes('--check'));
  if (wrong.length) {
    console.error(`Not what the sources give:\n${wrong.join('\n')}`);
    console.error('Run "deno task diagrams:render", and remove files that have no source.');
    Deno.exit(1);
  }
}
