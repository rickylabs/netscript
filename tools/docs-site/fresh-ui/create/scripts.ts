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
