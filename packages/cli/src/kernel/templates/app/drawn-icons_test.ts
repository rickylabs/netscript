import { assertEquals } from 'jsr:@std/assert@^1';
import { walk } from 'jsr:@std/fs@^1/walk';

const ASSETS = new URL('../../assets/', import.meta.url);

/** Symbols of the font that can stand in for an icon. A theme cannot choose their shape. */
const SYMBOL =
  /[\u00ab\u00bb\u00d7\u2022\u2039\u203a\u2100-\u214f\u2190-\u2bff\u{1f000}-\u{1faff}]/u;

/** The same symbols as an escape in CSS or TypeScript, or as an HTML entity. */
const ESCAPED =
  /\\u\{?(?:2[1-9a-f]|1f)|content:\s*'[^']*\\2[1-9a-f]|&(?:#x?\d|times|minus|bull|[a-z]*arr|check|[lr]s?aquo)/i;

/** Names of keys, and one place that only describes a key. */
const KEYS = /Ctrl\/⌘|⌘K|↑↓ Navigate · ↵ Open/g;

const withoutComments = (source: string): string =>
  source.replace(/^[ \t]*\{?\/\*[\s\S]*?\*\/\}?/gm, '').replace(/^\s*\/\/.*$/gm, '');

Deno.test('pages of a new project draw their icons instead of writing symbols', async () => {
  const found: string[] = [];
  let files = 0;
  for (const folder of ['app/', 'starters/']) {
    for await (
      const entry of walk(new URL(folder, ASSETS), {
        includeDirs: false,
        match: [/\.(tsx|css)\.template$/],
      })
    ) {
      files++;
      const source = withoutComments(await Deno.readTextFile(entry.path)).replaceAll(KEYS, '');
      for (const line of source.split('\n')) {
        if (SYMBOL.test(line) || ESCAPED.test(line)) {
          found.push(`${entry.name}: ${line.trim().slice(0, 160)}`);
        }
      }
    }
  }
  assertEquals(files > 50, true);
  assertEquals(found, [], 'Use `Icon` from `@netscript/fresh-ui/primitives`.');
});
