/** The starters and themes that a command on a page offers. The CLI defines both. */
import { TOKEN_PRESETS } from '@netscript/fresh-ui/token-config';
import { dirname, fromFileUrl, join } from '@std/path';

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

/** Resolve a workspace-relative path from either source files or the built Nitro SSR bundle. */
function readRepoFile(relativePath: string): string {
  let dir = dirname(fromFileUrl(import.meta.url));
  while (true) {
    try {
      return Deno.readTextFileSync(join(dir, relativePath));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      const parent = dirname(dir);
      if (parent === dir) {
        throw new Error(`Could not locate "${relativePath}" above "${import.meta.url}".`);
      }
      dir = parent;
    }
  }
}

/**
 * Read the shipped starters in registration order from the CLI source files without pulling private
 * CLI kernel modules into the workspace's isolated-declarations type graph.
 */
function readCliStarters(): readonly Choice[] {
  const registryText = readRepoFile(
    'packages/cli/src/kernel/application/registries/starter-registry.ts',
  );
  const startersText = readRepoFile('packages/cli/src/kernel/domain/scaffold/starters.ts');
  const orderMatch = /for\s*\(\s*const\s+\w+\s+of\s*\[([^\]]+)\]\s*\)/.exec(registryText);
  if (!orderMatch) {
    throw new Error('Could not read starter registration order from starter-registry.ts.');
  }
  const symbols = orderMatch[1].split(',').map((name) => name.trim()).filter(Boolean);
  const defs = new Map<string, Choice>();
  for (
    const match of startersText.matchAll(
      /export const (\w+):\s*Starter\s*=\s*\{[\s\S]*?id:\s*'([^']+)'[\s\S]*?name:\s*'([^']+)'/g,
    )
  ) {
    defs.set(match[1], { id: match[2], name: match[3] });
  }
  const choices = symbols.map((symbol) => {
    const choice = defs.get(symbol);
    if (!choice) {
      throw new Error(`Could not find Starter definition for "${symbol}" in starters.ts.`);
    }
    return choice;
  });
  if (choices.length === 0) throw new Error('No starters found in CLI starter registry.');
  return choices;
}

function readCliDefaultTheme(): string {
  const configText = readRepoFile('packages/cli/src/kernel/domain/ui/ui-config.ts');
  const match = /export const UI_DEFAULT_THEME\s*=\s*'([^']+)'/.exec(configText);
  if (!match) throw new Error('Could not read UI_DEFAULT_THEME from ui-config.ts.');
  return match[1];
}

const UI_DEFAULT_THEME = readCliDefaultTheme();

export const STARTERS: readonly Choice[] = readCliStarters();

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
