/** Writes the page attributes and the installed CSS of every theme for `/?fixture=floating`. */
import { buildRegistryCss } from '../../packages/fresh-ui/css.ts';
import { TOKEN_PRESETS } from '../../packages/fresh-ui/src/tokens/domain/token-presets.ts';

/** How the fixture server shows one theme. */
export interface PresetPage {
  readonly attributes: string;
  readonly css: string;
}

if (import.meta.main) {
  const pages: Record<string, PresetPage> = {};
  for (const { id, language, flavor, density } of TOKEN_PRESETS) {
    pages[id] = {
      attributes: `data-theme="${language}"${
        flavor ? ` data-flavor="${flavor}"` : ''
      } data-density="${density}"`,
      css: buildRegistryCss({
        theme: id,
        components: ['button', 'context-menu', 'hover-card', 'link-preview', 'menubar', 'popover'],
      }),
    };
  }
  await Deno.writeTextFile(
    new URL('./test-results/preset-pages.json', import.meta.url),
    JSON.stringify(pages),
  );
}
