/** The code of an article: the colours of its language, lines that wrap, and types of names. */
import type { NameRecord, Reference } from '../../reference/types.ts';
import { changeOf, highlight, type Token } from './highlight.ts';

const ENTITIES: Readonly<Record<string, string>> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&apos;': "'",
  '&amp;': '&',
};
const plain = (html: string): string =>
  html.replace(/&(?:lt|gt|quot|#39|#x27|apos|amp);/g, (entity) => ENTITIES[entity]);
const escape = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** A short name of a path or an option stays on one line. A long address breaks after a sign. */
const isWhole = (token: string): boolean =>
  token.length <= 32 && /^\S*[-/]\S*$|^\$\{\w+\}$/.test(token);
const withBreaks = (token: string): string =>
  token.length > 32 && !/\s/.test(token)
    ? escape(token).replace(/([/=?@])(?=[\w$])/g, '$1<wbr>')
    : escape(token);

/** A short option of a command stays with its value. */
const OPTION =
  /(<span class="code-tag(?: is-whole)?">--?[\w-]+<\/span>) (?!-|&|\|)(<span class="code-(?:string|number)(?: is-whole)?">[^<]*<\/span>|[^\s<>-][^\s<>]*)/g;
/** A call too long for a phone breaks at its bracket or its point, not inside a name. */
const CALL =
  /(?<=\(<\/span>)(?!<span class="code-punctuation">\)|$)|(?<=[\w)>])(?=<span class="code-punctuation">\.<\/span>)/g;
const PHONE = 36;
/** The bracket that opens a block never stands alone on the next line. */
const OPENER =
  /(<span class="code-\w+(?: is-whole)?">[^<]*<\/span>|[^\s<>]+) (<span class="code-punctuation">[{([]+<\/span>)$/;

function paint(line: readonly Token[], types: ReadonlyMap<string, string>): string {
  const isLong = line.reduce((sum, [token]) => sum + token.length, 0) > PHONE;
  const html = line.map(([token, role]) => {
    const type = types.get(token);
    if (type) {
      const card = type.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
      return `<span tabindex="0" data-type-card="${card}" class="code-${role || 'type'}">${
        escape(token)
      }</span>`;
    }
    if (!role) return withBreaks(token);
    return `<span class="code-${role}${isWhole(token) ? ' is-whole' : ''}">${
      withBreaks(token)
    }</span>${/[=/@]$/.test(token) ? '<wbr>' : ''}`;
  }).join('')
    .replace(
      OPTION,
      (all, option, value) =>
        plain(`${option}${value}`.replace(/<[^>]+>/g, '')).length <= 30
          ? `<span class="is-whole">${option} ${value}</span>`
          : all,
    )
    .replace(OPENER, '<span class="is-whole">$1 $2</span>');
  return isLong ? html.replace(CALL, '<wbr>') : html;
}

/** The card of a name: its signature, what it does and where it comes from. */
function typeCard({ description, forms }: NameRecord, specifier: string): string {
  const [first] = description.split(/\n\s*\n|(?<=[.!?])\s/);
  const note = escape(first.replace(/\s+/g, ' ').trim()).replace(/`([^`]+)`/g, '<code>$1</code>');
  return `<pre><code>${codeLines(forms[0].signature, 'ts')}</code></pre>${
    note && `<p>${note}</p>`
  }` +
    `<pre><code>${codeLines(`from '${specifier}'`, 'ts')}</code></pre>`;
}

/** The cards of the names that a sample imports from NetScript, from the installed packages. */
function importedTypes(source: string, reference?: Reference): Map<string, string> {
  const types = new Map<string, string>();
  for (
    const [, bindings, specifier] of source.matchAll(
      /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"](@netscript\/[^'"]+)['"]/g,
    )
  ) {
    const names = reference?.modules.find((item) => item.specifier === specifier)?.names;
    if (!names) continue;
    for (const binding of bindings.split(',')) {
      const [name, alias = name] = binding.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      const record = names.find((item) => item.name === name);
      if (record?.forms[0]?.signature) types.set(alias, typeCard(record, specifier));
    }
  }
  return types;
}

/**
 * The lines of a sample. Each one is a block that keeps its line break, so the text of the element
 * stays exactly the source. `--i` is the indent that a wrapped line keeps.
 */
export function codeLines(source: string, language: string, reference?: Reference): string {
  const lines = source.split('\n');
  const tokens = highlight(source, language);
  const types = importedTypes(source, reference);
  const last = lines.length - (lines.at(-1) === '' ? 1 : 0);
  return tokens.slice(0, last).map((line, index) => {
    const text = lines[index];
    const change = language === 'diff' ? changeOf(text) ?? 'same' : undefined;
    // The sign of a change stands in the margin, where every line has a place for it.
    const signed = change === 'added' || change === 'removed' || (change === 'same' && !!text);
    const code = signed ? `<i>${text[0]}</i>${paint(line.slice(1), types)}` : paint(line, types);
    const indent = (signed ? text.slice(1) : text).search(/\S|$/);
    return `<span class="ln${change ? ` is-${change}` : ''}"${
      indent ? ` style="--i:${indent}"` : ''
    }>${code}${index < lines.length - 1 ? '\n' : ''}</span>`;
  }).join('');
}

/** Gives every block of code in an article its colours. The frame and the source stay the same. */
export function enhanceCode(html: string, reference?: Reference): string {
  return html.replace(
    /(<pre\b[^>]*><code class="language-([\w-]+)\b[^"]*">)([\s\S]*?)(<\/code><\/pre>)/g,
    (all, open: string, language: string, body: string, close: string) => {
      const text = body.replace(/<\/?span(?: class="[^"]*")?>/g, '');
      return text.includes('<') ? all : open + codeLines(plain(text), language, reference) + close;
    },
  );
}
