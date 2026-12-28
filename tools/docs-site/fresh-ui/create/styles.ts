/** The stylesheets of the theme builder. The first one loads with the page, the others with their part. */
import { FRONT_FONTS, PAGE } from './facts.ts';

const ROOT = new URL('../../../../', import.meta.url);
const LANDING = 'apps/docs/landing/styles/';
const OWN = 'tools/docs-site/fresh-ui/create/styles/';
const NAMES = 'docs/site/assets/fonts/catalog/names.css';

const SHEETS: Readonly<Record<string, readonly string[]>> = {
  page: [
    // The page has the colors, the buttons and the windows of the landing page.
    LANDING + 'tokens.css',
    LANDING + 'controls.css',
    OWN + 'page.css',
    OWN + 'front.css',
    OWN + 'take.css',
  ],
  list: [OWN + 'list.css'],
  wall: [OWN + 'wall.css'],
  edit: [OWN + 'edit.css'],
};

export interface SheetSource {
  readonly path: string;
  readonly content: string;
  readonly sources: readonly string[];
}

const read = (path: string): Promise<string> => Deno.readTextFile(new URL(path, ROOT));

export async function* createStyles(): AsyncGenerator<SheetSource> {
  for (const [name, sources] of Object.entries(SHEETS)) {
    yield {
      path: `create/${name}.css`,
      content: (await Promise.all(sources.map(read))).join('\n'),
      sources,
    };
  }
  yield* fontNames(await read(NAMES));
}

/** Each font has its name in a file of its own. The names that the first screen shows are in one file. */
function* fontNames(css: string): Generator<SheetSource> {
  const faces = new Map<string, string>();
  for (const [, face, id] of css.matchAll(/^(@font-face \{.+\})\n\[data-font='([\w-]+)'\]/gm)) {
    faces.set(id, face);
  }
  const sources = [NAMES];
  for (const [id, content] of faces) yield { path: `create/names/${id}.css`, content, sources };
  const front = FRONT_FONTS.map((id) => {
    const face = faces.get(id);
    if (!face) throw new Error(`${NAMES} has no letters of ${id}`);
    return face;
  });
  yield { path: PAGE.frontNames, content: front.join('\n'), sources };
}
