import { assert, assertEquals } from '@std/assert';
import { walk } from 'jsr:@std/fs@^1/walk';

const REGISTRY = new URL('../../registry/', import.meta.url);

/**
 * Symbols that can stand in for an icon: arrows, mathematical, technical and geometric symbols,
 * dingbats, emoji, and the letters and punctuation that look like one. `…`, `·` and `–` are text.
 */
const SYMBOL =
  /[\u00ab\u00bb\u00d7\u0192\u2022\u2039\u203a\u2100-\u214f\u2190-\u2bff\u{1f000}-\u{1faff}]/u;

/** The same symbols written as an escape in CSS or TypeScript, or as an HTML entity. */
const ESCAPED =
  /\\u\{?(?:2[1-9a-f]|1f)|content:\s*'[^']*\\2[1-9a-f]|&(?:#x?\d|times|[lrud]arr|check)/i;

/** Symbols that are text: names of keys, signs, and an arrow inside a sentence. */
const TEXT: Readonly<Record<string, readonly string[]>> = {
  'components/ui/code-block.tsx': ["'−'", '−{removals}'],
  'components/ui/command-palette.tsx': ['<kbd>↑↓</kbd>', '<kbd>↵</kbd>'],
  'components/ui/flow-diagram.tsx': ['?? edge.from} → {'],
  'components/ui/input-otp.tsx': ["data-part='separator'>−</span>"],
  'components/ui/push-permission-banner.tsx': ['Share → Add to Home Screen'],
  'components/ui/search.tsx': ["shortcut = '⌘K'"],
};

/** Removes comments that start a line, so that `'/*'` inside a string cannot hide code. */
const withoutComments = (source: string): string =>
  source.replace(/^[ \t]*\{?\/\*[\s\S]*?\*\/\}?/gm, '').replace(/^\s*\/\/.*$/gm, '');

const symbolLines = (source: string): string[] =>
  withoutComments(source).split('\n').filter((line) => SYMBOL.test(line) || ESCAPED.test(line));

Deno.test('registry sources draw their icons instead of writing symbols from the font', async () => {
  const found: string[] = [];
  let files = 0;
  for await (const entry of walk(REGISTRY, { exts: ['.ts', '.tsx', '.css'], includeDirs: false })) {
    const path = entry.path.replaceAll('\\', '/').split('/registry/').at(-1) ?? entry.path;
    let source = await Deno.readTextFile(entry.path);
    for (const text of TEXT[path] ?? []) {
      assert(source.includes(text), `${path} no longer contains ${text}`);
      source = source.replaceAll(text, '');
    }
    files++;
    found.push(...symbolLines(source).map((line) => `${path}: ${line.trim()}`));
  }
  assert(files > 100);
  assertEquals(found, [], 'Use `Icon` from `@netscript/fresh-ui/primitives`.');
});

Deno.test('the search finds every way to write a symbol', () => {
  for (
    const line of [
      "<span aria-hidden='true'>›</span>",
      ...['✓', '×', '≠', '⊕', '◎', '⟳', '⌕', '↗', 'ƒ', '▾', '•', '☰', 'ℹ', '🔍'].map((s) =>
        `'${s}'`
      ),
      "  content: '\\2713';",
      "const mark = '\\u2713';",
      '<b>&times;</b>',
      "if (type.endsWith('/*')) return '›';\n/** Comment. */",
    ]
  ) assertEquals(symbolLines(line).length, 1, line);
  for (const line of ["'Search…'", "'12 · 80'", '/* a → b */', '  // a → b', "content: '';"]) {
    assertEquals(symbolLines(line), [], line);
  }
});
