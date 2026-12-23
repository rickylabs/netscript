/** Turns a checked sample into the lines that the page shows. */
import { highlight } from '../content/code/highlight.ts';
import type { LineName } from '../content/code/lines.ts';
import { markRange } from '../content/code/lines.ts';
import { highlightTypeScript } from '../content/code/ts-highlight.ts';
import type { CodeLine, CodePiece, CodeRun } from './model.ts';

/** The part of a file that the page shows. */
const REGION = /^\/\/ #region sample\n([\s\S]*?)\n\/\/ #endregion$/m;
/**
 * `//@name other` at the end of a line gives it names, and `{/*@name*\/}` does that between tags.
 * All lines from `//@name` to `//@end-name` have the name. The page shows none of this.
 */
const KEYS = /\s*(?:\/\/@([\w -]+)|\{\/\*@([\w -]+)\*\/\})$/;
const END = 'end-';
/** A group with more characters than this may break, because it does not fit a phone. */
const KEPT_WIDTH = 38;

export interface Region {
  readonly text: string;
  /** Line of its start in the file, from 0. */
  readonly offset: number;
}

export function readRegion(source: string, name: string): Region {
  const found = REGION.exec(source);
  if (!found) throw new Error(`${name} has no "// #region sample".`);
  return { text: found[1], offset: source.slice(0, found.index).split('\n').length };
}

/** The names that a line has at its end. */
function keysOf(line: string): string[] {
  const found = KEYS.exec(line);
  return found ? (found[1] ?? found[2]).trim().split(' ') : [];
}

/** Colour the region of a file and mark its names. The lines of `names` count in the file. */
export function readLines(
  source: string,
  region: Region,
  tsx: boolean,
  names: readonly LineName[],
): CodeLine[] {
  // The highlighter reads the whole file, because a region can start inside an object.
  const coloured = highlightTypeScript(source, tsx, false);
  let open = '';
  return region.text.split('\n').map((raw, index, all) => {
    const found = KEYS.exec(raw);
    const text = found ? raw.slice(0, found.index) : raw;
    let keys = found ? keysOf(raw) : open ? [open] : [];
    const end = keys.find((key) => key.startsWith(END))?.slice(END.length);
    if (end) {
      keys = [end];
      open = '';
    } else if (
      keys[0] && all.slice(index + 1).some((next) => keysOf(next).includes(END + keys[0]))
    ) {
      open = keys[0];
    }
    const line = index + region.offset;
    const marked = names.filter((name) => name.line === line).reduce<readonly CodePiece[]>(
      (pieces, { column, length, card }) =>
        markRange(pieces, column, column + length, ([part, syntax = '']) => [part, syntax, card]),
      coloured[line],
    );
    return {
      indent: /^ */.exec(text)![0].length,
      keys,
      runs: splitRuns(text, cutPieces(marked, 0, text.length)),
    };
  });
}

/** Colour a text that is no sample, such as the answer of a model. */
export function readPlainLines(source: string, language: string): CodeLine[] {
  const coloured = highlight(source, language);
  return source.split('\n').map((text, line) => ({
    indent: /^ */.exec(text)![0].length,
    keys: [],
    runs: splitRuns(text, cutPieces(coloured[line], 0, text.length)),
  }));
}

/** Keep a short group such as `({ email })` together when a long line has to break. */
function splitRuns(text: string, pieces: readonly CodePiece[]): CodeRun[] {
  const runs: CodeRun[] = [];
  let from = 0;
  const add = (to: number, kept: boolean) => {
    if (to > from) runs.push({ kept, pieces: cutPieces(pieces, from, to) });
    from = to;
  };
  for (const [start, end] of keptRanges(text)) {
    add(start, false);
    add(end, true);
  }
  add(text.length, false);
  return runs;
}

/** The ranges of the groups that stay together. No range overlaps another one. */
export function keptRanges(text: string): [from: number, to: number][] {
  const indent = /^ */.exec(text)![0].length;
  const ranges: [number, number][] = [];
  const open: number[] = [];
  let quote = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === '\\') index++;
      else if (char === quote) quote = '';
    } else if (`'"\``.includes(char)) quote = char;
    else if ('([{'.includes(char)) open.push(index);
    else if (')]}'.includes(char) && open.length > 0) {
      const start = open.pop()!;
      const space = text.indexOf(' ', index);
      const word = text.slice(text.lastIndexOf(' ', start) + 1, space < 0 ? undefined : space);
      if (text.slice(start, index).includes(' ') && word.length + indent <= KEPT_WIDTH) {
        ranges.push([start, index + 1]);
      }
    }
  }
  // The bracket at the end of `=> {` never stands alone on a row.
  const last = /(?:=>|\)) [([{]$/.exec(text);
  if (last?.index) ranges.push([last.index, text.length]);

  const joined: [number, number][] = [];
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    const before = joined.at(-1);
    if (before && from <= before[1]) before[1] = Math.max(before[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

/** Take a part of the pieces. Neighbours with the same colour become one piece. */
function cutPieces(pieces: readonly CodePiece[], from: number, to: number): CodePiece[] {
  const cut: CodePiece[] = [];
  let start = 0;
  for (const [text, syntax = '', card] of pieces) {
    const part = text.slice(Math.max(0, from - start), Math.max(0, to - start));
    start += text.length;
    if (!part) continue;
    const before = cut.at(-1);
    const plain = card === undefined && before?.[2] === undefined;
    if (before && plain && (before[1] === syntax || !part.trim())) {
      cut[cut.length - 1] = [before[0] + part, before[1]];
    } else cut.push(card === undefined ? [part, syntax] : [part, syntax, card]);
  }
  return cut;
}
