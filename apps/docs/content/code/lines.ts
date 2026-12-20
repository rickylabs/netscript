import { highlight, textOf, type Token } from './highlight.ts';
import type { CodeLine } from './model.ts';

/** A name on a line, with the number of its type card. */
export interface LineName {
  readonly line: number;
  readonly column: number;
  readonly length: number;
  readonly card: number;
}

/** Colour a source and mark its names. */
export function colourLines(
  source: string,
  language: string,
  names: readonly LineName[] = [],
): Token[][] {
  return highlight(source, language).map((tokens, line) =>
    names.filter((name) => name.line === line).reduce(
      (marked, { column, length, card }) =>
        markRange(marked, column, column + length, ([text, syntax = '']) => [text, syntax, card]),
      tokens,
    )
  );
}

/** Change the tokens between two columns and leave the others as they are. */
export function markRange(
  tokens: readonly Token[],
  from: number,
  to: number,
  change: (token: Token) => Token,
): Token[] {
  const marked: Token[] = [];
  let start = 0;
  for (const token of tokens) {
    const [text, ...rest] = token;
    const inner = Math.min(Math.max(from - start, 0), text.length);
    const outer = Math.min(Math.max(to - start, 0), text.length);
    for (
      const [part, inside] of [
        [text.slice(0, inner), false],
        [text.slice(inner, outer), true],
        [text.slice(outer), false],
      ] as const
    ) {
      if (part) marked.push(inside ? change([part, ...rest]) : [part, ...rest]);
    }
    start += text.length;
  }
  return marked;
}

/**
 * Read the line numbers of a `focus` note, such as "line 4", "lines 4 to 9" or "lines 1, 3 and 7".
 * Returns `undefined` when the note has another form or contains a reversed range.
 */
export function readFocus(note: string): ReadonlySet<number> | undefined {
  const list = /^lines? (\d+(?: to \d+)?(?:(?:, | and )\d+(?: to \d+)?)*)$/.exec(note)?.[1];
  if (!list) return undefined;
  const lines = new Set<number>();
  for (const part of list.split(/, | and /)) {
    const [first, last = first] = part.split(' to ').map(Number);
    if (first > last) return undefined;
    for (let line = first; line <= last; line++) lines.add(line);
  }
  return lines;
}

/**
 * For each line of a shell block, whether an unescaped trailing `\` immediately before the newline
 * continues the command onto the next line (outside comments and single-quoted strings).
 */
export function shellContinuations(lines: readonly string[]): boolean[] {
  let quote: "'" | '"' | undefined;
  return lines.map((line) => {
    let continues = false;
    let wordStart = quote === undefined;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote === "'") {
        if (ch === "'") quote = undefined;
        continue;
      }
      if (quote === '"') {
        if (ch === '\\') {
          if (i + 1 === line.length) continues = true;
          else i++;
        } else if (ch === '"') {
          quote = undefined;
        }
        continue;
      }
      if (ch === '#' && wordStart) break;
      if (ch === '\\') {
        if (i + 1 === line.length) continues = true;
        else {
          i++;
          wordStart = false;
        }
      } else if (ch === "'" || ch === '"') {
        quote = ch;
        wordStart = false;
      } else {
        wordStart = /[\s;|&()<>]/.test(ch);
      }
    }
    return continues;
  });
}

/** Give each line of a terminal its prompt. A line after `\` continues the command. */
export function readCommands(lines: readonly Token[][]): CodeLine[] {
  const raw = lines.map(textOf);
  const continued = shellContinuations(raw);
  return lines.map((tokens, index) => {
    const continues = index > 0 && continued[index - 1];
    const isCommand = /^[^\s#]/.test(raw[index]);
    return { tokens, prompt: isCommand && !continues ? '$' : ' ' };
  });
}

/** The lines of two versions in one list, as an editor shows a change. */
export function compareLines<T>(
  before: readonly T[],
  after: readonly T[],
  textOfLine: (line: T) => string,
): { line: T; change?: 'added' | 'removed' }[] {
  const [a, b] = [before.map(textOfLine), after.map(textOfLine)];
  // Length of the longest common part of the rest of both versions.
  const common = Array.from(
    { length: a.length + 1 },
    () => new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j]
        ? common[i + 1][j + 1] + 1
        : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const lines: { line: T; change?: 'added' | 'removed' }[] = [];
  for (let [i, j] = [0, 0]; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ line: after[j] });
      [i, j] = [i + 1, j + 1];
    } else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) {
      lines.push({ line: before[i++], change: 'removed' });
    } else lines.push({ line: after[j++], change: 'added' });
  }
  return lines;
}
