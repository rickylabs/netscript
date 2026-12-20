/** A type that an editor shows, short enough for a card. */
export interface Signature {
  readonly text: string;
  /** The type with every member, when `text` leaves some out. */
  readonly full?: string;
}

/** Characters in a line of a card. A longer line breaks at its brackets. */
const WIDTH = 54;
const LINES = 12;

type Part = string | Group;

interface Group {
  readonly open: string;
  readonly close: string;
  /** The content, split at its commas or semicolons. */
  readonly items: readonly (readonly Part[])[];
  readonly separator: string;
}

const CLOSE: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '<': '>' };
const WORD =
  /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|=>|[^\s"'`=<>()[\]{},;]+|\S|\s+/g;

/**
 * Lay out the type of a name.
 *
 * Objects stand on several lines. When the type needs more than 12 lines, the objects inside are
 * folded to `{…}`, the deepest first.
 */
export function formatSignature(source: string): Signature {
  const words = source.replace(/(?<![.\w])\.\.\.(?=[,>\s]|$)/g, '…').match(WORD) ?? [];
  const parts = readParts(words.map((word) => word.trim() ? word : ' '), { at: 0 });
  const full = print(parts, 0, 0).trimEnd();
  if (full.split('\n').length <= LINES) return { text: full };
  for (let depth = depthOf(parts) - 1; depth >= 0; depth--) {
    const text = print(fold(parts, depth), 0, 0).trimEnd();
    if (text.split('\n').length <= LINES || depth === 0) return { text: cut(text), full };
  }
  return { text: cut(full), full };
}

function cut(text: string): string {
  const lines = text.split('\n');
  return lines.length <= LINES ? text : [...lines.slice(0, LINES - 1), '…'].join('\n');
}

function readParts(words: readonly string[], cursor: { at: number }, end?: string): Part[] {
  const parts: Part[] = [];
  while (cursor.at < words.length && words[cursor.at] !== end) {
    const word = words[cursor.at++];
    if (!(word in CLOSE)) {
      const last = parts.at(-1);
      if (typeof last === 'string' && !/^[,;]$/.test(word) && !/^[,;]$/.test(last)) {
        parts[parts.length - 1] = last + (last.endsWith(' ') && word === ' ' ? '' : word);
      } else parts.push(word);
      continue;
    }
    const inner = readParts(words, cursor, CLOSE[word]);
    cursor.at++;
    const separator = inner.includes(';') ? ';' : ',';
    const items: Part[][] = [[]];
    for (const part of inner) {
      if (part === separator) items.push([]);
      else items.at(-1)!.push(part);
    }
    parts.push({
      open: word,
      close: CLOSE[word],
      separator: word === '{' && inner.length > 0 && !inner.includes(',') ? ';' : separator,
      items: items.map(trim).filter((item) => item.length > 0),
    });
  }
  return parts;
}

function trim(parts: readonly Part[]): Part[] {
  return parts
    .map((part, index) => {
      if (typeof part !== 'string') return part;
      const start = index === 0 ? part.trimStart() : part;
      return index === parts.length - 1 ? start.trimEnd() : start;
    })
    .filter((part) => part !== '');
}

/** How many objects stand inside one another. */
function depthOf(parts: readonly Part[]): number {
  return Math.max(
    0,
    ...parts.map((part) =>
      typeof part === 'string' ? 0 : Number(part.open === '{') + depthOf(part.items.flat())
    ),
  );
}

function fold(parts: readonly Part[], depth: number): Part[] {
  return parts.map((part) => {
    if (typeof part === 'string') return part;
    if (part.open === '{' && depth === 0 && part.items.length > 0) return '{…}';
    const inner = part.open === '{' ? depth - 1 : depth;
    return { ...part, items: part.items.map((item) => fold(item, inner)) };
  });
}

function print(parts: readonly Part[], indent: number, start: number): string {
  let text = '';
  for (const [index, part] of parts.entries()) {
    const column = text.includes('\n')
      ? text.length - text.lastIndexOf('\n') - 1
      : start + text.length;
    if (typeof part === 'string') text += part;
    else text += printGroup(part, indent, column, lengthAfter(parts, index + 1));
  }
  return text;
}

function printGroup(group: Group, indent: number, column: number, after: number): string {
  const { open, close, items, separator } = group;
  const line = flat([group]);
  if (line !== undefined && column + line.length + after <= WIDTH) return line;
  if (items.length === 0) return open + close;
  const inner = indent + 2;
  const newLine = (spaces: number) => `\n${' '.repeat(spaces)}`;
  if (open === '{') {
    return open + items.map((item) => newLine(inner) + print(item, inner, inner) + separator)
      .join('') +
      newLine(indent) + close;
  }
  const single = items.map(flat);
  // `Name<"a", {` keeps the short values beside the only object on its first and last line.
  const broken = single.indexOf(undefined);
  const [object, ...others] = items[broken] ?? [];
  if (
    open !== '(' && broken === single.lastIndexOf(undefined) && others.length === 0 &&
    typeof object === 'object' && object.open === '{'
  ) {
    const lead = single.slice(0, broken).map((item) => `${item}${separator} `).join('');
    const trail = single.slice(broken + 1).map((item) => `${separator} ${item}`).join('');
    const start = column + open.length + lead.length;
    if (start < WIDTH) return open + lead + print([object], indent, start) + trail + close;
  }
  const joined = single.join(`${separator} `);
  if (single.every((item) => item !== undefined) && inner + joined.length <= WIDTH) {
    return open + newLine(inner) + joined + newLine(indent) + close;
  }
  return open +
    items.map((item) => newLine(inner) + print(item, inner, inner)).join(separator) +
    newLine(indent) + close;
}

/** The parts on one line, or `undefined` when an object needs its own lines. */
function flat(parts: readonly Part[]): string | undefined {
  let text = '';
  for (const part of parts) {
    if (typeof part === 'string') text += part;
    else {
      const items = part.items.map(flat);
      if (items.includes(undefined) || (part.open === '{' && items.length > 0)) return undefined;
      text += part.open + items.join(`${part.separator} `) + part.close;
    }
  }
  return text;
}

/** Characters that have to stand on the line of a closing bracket. */
function lengthAfter(parts: readonly Part[], index: number): number {
  const next = parts[index];
  return typeof next === 'string' ? (/^[^\s]*/.exec(next)?.[0].length ?? 0) : 0;
}
