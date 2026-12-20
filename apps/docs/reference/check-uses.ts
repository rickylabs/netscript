/** Checks the names that the front matter of a page lists against the records of the source. */
import type { Page } from '../content/page.ts';
import type { Problems } from '../content/problems.ts';
import type { Reference } from './types.ts';

/**
 * Report each symbol and each command of a page that does not exist.
 *
 * `lineOf` returns the line of a text in the file of a page.
 */
export function checkUses(
  pages: readonly Page[],
  reference: Reference,
  lineOf: (page: Page, text: string) => number,
  problems: Problems,
): void {
  const modules = new Map(
    reference.modules.map(({ specifier, names }) => [
      specifier,
      new Set(names.map(({ name }) => name)),
    ]),
  );
  const commands = new Set(reference.commands.map(({ command }) => command));
  for (const page of pages) {
    for (const symbol of page.frontMatter.symbols) {
      const [specifier, name] = symbol.split('#');
      const names = modules.get(specifier);
      if (names?.has(name)) continue;
      problems.add(
        page.file,
        lineOf(page, symbol),
        names
          ? `The module "${specifier}" has no export "${name}". Correct the symbol, or run ` +
            `"deno task reference ${specifier}" to see its exports.`
          : `The symbol "${symbol}" names no published module. Correct the part before "#".`,
      );
    }
    for (const command of page.frontMatter.commands) {
      if (isCommand(commands, command)) continue;
      problems.add(
        page.file,
        lineOf(page, command),
        `The CLI has no command "${command}". Correct it, or look it up in llms.txt of the build.`,
      );
    }
  }
}

/** A page can list a command with its arguments, such as `netscript ui:apply --preset cupertino`. */
function isCommand(commands: ReadonlySet<string>, text: string): boolean {
  // Only commands of the CLI have a record. `deno task dev` belongs to the project.
  if (!text.startsWith('netscript ')) return true;
  const words = text.split(/\s+/);
  return words.some((_, index) => commands.has(words.slice(0, words.length - index).join(' ')));
}
