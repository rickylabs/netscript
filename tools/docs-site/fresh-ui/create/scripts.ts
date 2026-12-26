import { DEFAULT_SCREEN } from '../catalog.ts';

/** The bundler adds a hash to the name of a module that loads later. */
export function scriptOf(files: readonly string[], module: string): string {
  const names = files.filter((file) => new RegExp(`^${module}-[A-Z0-9]+\\.js$`).test(file));
  if (names.length !== 1) throw new Error(`Expected one module ${module}, found ${names.length}`);
  return names[0];
}

/** What the first change needs in the page and in the app, after the scripts of the first screen. */
export const AHEAD: Readonly<Record<'page' | 'app', readonly string[]>> = {
  page: ['builder-shuffle', 'preset', 'brand'],
  app: ['live', DEFAULT_SCREEN, 'preview-overrides'],
};

/** The scripts of a bundle, all in one folder, with every file that they import. */
export async function withImports(
  scripts: readonly string[],
  read: (name: string) => Promise<string>,
): Promise<Set<string>> {
  const found = new Set<string>();
  const visit = async (name: string): Promise<void> => {
    if (found.has(name)) return;
    found.add(name);
    // A dynamic import loads later, so it does not count.
    for (const [, next] of (await read(name)).matchAll(/(?:from|import)\s*["']\.\/([^"']+)["']/g)) {
      await visit(next);
    }
  };
  for (const name of scripts) await visit(name);
  return found;
}
