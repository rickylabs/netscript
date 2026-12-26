/** The page `/create/`, for both docs sites. `render.tsx` has drawn its HTML before. */
import { PREVIEW_ROOT } from '../catalog.ts';
import type { ReferencePage } from '../render.ts';
import { PAGE, pageFile } from './facts.ts';
import { AHEAD, scriptOf, withImports } from './scripts.ts';

/** Where the generator puts the drawn page and the scripts. */
const OUTPUT = new URL('../../../../.llm/tmp/fresh-ui-docs/', import.meta.url);

/** The commands start the CLI of this release. */
export const withRelease = (html: string, release: string): string =>
  html.replaceAll('/cli@VERSION', `/cli@${release}`);

export async function createPage({ release }: { release: string }): Promise<ReferencePage> {
  const kind = release.includes('-') ? 'preview' : 'stable';
  const page = await Deno.readTextFile(new URL(`create/${pageFile(kind)}`, OUTPUT));
  const imports = (scripts: readonly string[]) =>
    withImports(scripts, (name) => Deno.readTextFile(new URL(`js/${name}`, OUTPUT)));
  const files = JSON.parse(await Deno.readTextFile(new URL('bundle-files.json', OUTPUT)));
  const scripts = await imports(['create.js']);
  /** The names of the scripts that load after the first screen, for one trip. */
  const later = async (modules: readonly string[], known: ReadonlySet<string>) =>
    [...(await imports(modules.map((name) => scriptOf(files, name)))).difference(known)].join(' ');
  return {
    url: '/create/',
    title: 'Theme builder',
    description:
      'Choose a theme for a NetScript app, change its colors, fonts and shapes in the app itself, and copy one command.',
    layout: 'layouts/stage.vto',
    order: 2,
    edit_source: '/design-system/components.page.ts',
    content: `<link rel="stylesheet" href="${PREVIEW_ROOT}create/page.css">` +
      withRelease(page, release) +
      `<link rel="stylesheet" href="${PREVIEW_ROOT}${PAGE.frontNames}">` +
      // With their names on the page, all of them come in one trip.
      [...scripts].map((name) => `<link rel="modulepreload" href="${PREVIEW_ROOT}js/${name}">`)
        .join('') +
      `<script type="module" src="${PREVIEW_ROOT}js/create.js" ` +
      `data-for-page="${await later(AHEAD.page, scripts)}" ` +
      `data-for-app="${await later(AHEAD.app, await imports(['preview.js']))}"></script>`,
  };
}
