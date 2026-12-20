/** The starters and themes that a command on a page offers. The CLI defines both. */
import { TOKEN_PRESETS } from '@netscript/fresh-ui/token-config';
import { DEFAULT_STARTER_REGISTRY } from '../../../packages/cli/src/kernel/application/registries/starter-registry.ts';
import { UI_DEFAULT_THEME } from '../../../packages/cli/src/kernel/domain/ui/ui-config.ts';

/** An entry of a list. Its id is the value of the option in the command. */
export interface Choice {
  readonly id: string;
  readonly name: string;
}

export interface Theme extends Choice {
  /** A few words beside the name. */
  readonly hint: string;
}

/** The lists below a command. The first theme is the default, which needs no option. */
export interface Choices {
  readonly starters?: readonly Choice[];
  readonly themes: readonly Theme[];
}

export const STARTERS: readonly Choice[] = DEFAULT_STARTER_REGISTRY.entries()
  .map(([id, { name }]) => ({ id, name }));

/** The number of themes that the CLI has. */
export const THEME_COUNT: number = TOKEN_PRESETS.length;

/** Add the names to the themes of `docs/content/_data/themes.json`. An error names a wrong entry. */
export function readThemes(
  entries: readonly { readonly id: string; readonly hint: string }[],
): readonly Theme[] {
  const unknown = entries.find(({ id }) => !TOKEN_PRESETS.some((preset) => preset.id === id));
  if (unknown) throw new Error(`The CLI has no theme "${unknown.id}". Correct the id.`);
  if (`theme-${entries[0]?.id}` !== UI_DEFAULT_THEME) {
    throw new Error(`The first theme is the default of the CLI, "${UI_DEFAULT_THEME.slice(6)}".`);
  }
  return entries.map(({ id, hint }) => ({ id, hint, name: titleCase(id) }));
}

/** `studio-utility` becomes "Studio Utility". */
function titleCase(id: string): string {
  return id.split('-').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
}
