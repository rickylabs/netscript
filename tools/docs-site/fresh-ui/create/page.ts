/** The page `/create/`, for both docs sites. `render.tsx` has drawn its HTML before. */
import { PREVIEW_ROOT } from '../catalog.ts';
import type { ReferencePage } from '../render.ts';
import { PAGE, pageFile } from './facts.ts';

/** Where the generator puts the drawn page and the facts of the settings. */
const CREATE_OUTPUT = new URL(
  '../../../../.llm/tmp/fresh-ui-docs/create/',
  import.meta.url,
);

export async function createPage({ release }: { release: string }): Promise<ReferencePage> {
  const kind = release.includes('-') ? 'preview' : 'stable';
  const page = await Deno.readTextFile(new URL(pageFile(kind), CREATE_OUTPUT));
  return {
    url: '/create/',
    title: 'Theme builder',
    description:
      'Choose a theme for a NetScript app, change its colors, fonts and shapes in the app itself, and copy one command.',
    layout: 'layouts/stage.vto',
    order: 2,
    edit_source: '/design-system/components.page.ts',
    content: `<link rel="stylesheet" href="${PREVIEW_ROOT}create/page.css">` +
      page.replaceAll('/cli@VERSION', `/cli@${release}`) +
      `<link rel="stylesheet" href="${PREVIEW_ROOT}${PAGE.frontNames}">` +
      `<script type="module" src="${PREVIEW_ROOT}js/create.js"></script>`,
  };
}
