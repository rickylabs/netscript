/** Writes the page attributes and the installed CSS of every theme for the fixtures of the floating surfaces. */
import { buildRegistryCss } from '../../packages/fresh-ui/css.ts';
import { TOKEN_PRESETS } from '../../packages/fresh-ui/src/tokens/domain/token-presets.ts';

/** How the fixture server shows one theme. */
export interface PresetPage {
  readonly attributes: string;
  readonly css: string;
}

/** The forms of the rows of a menu in the theme builder. */
const MENU_FORMS = ['band', 'caret', 'index', 'ink', 'inset', 'sheet', 'tiles'] as const;

if (import.meta.main) {
  const pages: Record<string, PresetPage> = {};
  for (const { id, language, flavor, density } of TOKEN_PRESETS) {
    const attributes = `data-theme="${language}"${
      flavor ? ` data-flavor="${flavor}"` : ''
    } data-density="${density}"`;
    pages[id] = {
      attributes,
      css: buildRegistryCss({
        theme: id,
        components: ['button', 'context-menu', 'hover-card', 'link-preview', 'menubar', 'popover'],
      }),
    };
    if (id !== 'ns-one' && id !== 'tonal') continue;
    for (const menus of MENU_FORMS) {
      pages[`${id} ${menus}`] = {
        attributes: `${attributes} data-form-menus="${menus}"`,
        css: buildRegistryCss({
          theme: { version: 2, theme: id, settings: { menus } },
          components: ['menubar'],
        }),
      };
    }
  }
  await Deno.writeTextFile(
    new URL('./test-results/preset-pages.json', import.meta.url),
    JSON.stringify(pages),
  );
}
