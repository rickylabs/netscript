/** Reads a command, for the server and for the browser, which changes some of the commands. */
import { type CommandWords, commandWords } from '../content/code/shell.ts';
import type { CodePiece, CodeRun } from './model.ts';

/** A run of a command. Between two words it follows a space, inside of a word it does not. */
export interface CommandRun extends CodeRun {
  /** The word before goes on here, and the row may break. */
  readonly goesOn?: boolean;
}

/** An option stays together with its value up to this length. */
const KEPT_WIDTH = 34;
const WORD = /(?:'[^']*'|"[^"]*"|[^\s'"])+/g;
const OPTION = /^--?\w/;

/** Each word has the colour that the documentation gives it. */
function piecesOf(word: string, isProgram: boolean, names: CommandWords): CodePiece[] {
  if (isProgram) {
    names.start(word);
    return [[word, 'function']];
  }
  if (/^['"]/.test(word)) return [[word, 'string']];
  if (!OPTION.test(word)) {
    const syntax = names.next(word);
    return [syntax ? [word, syntax] : [word]];
  }
  names.end();
  const at = word.indexOf('=');
  if (at < 0) return [[word, 'tag']];
  return [[word.slice(0, at), 'tag'], ['=', 'punctuation'], [word.slice(at + 1)]];
}

/** The runs of a long word. A code of a theme breaks after a dot, and an address before a `{`. */
function runsOf(word: string, isProgram: boolean, names: CommandWords): CommandRun[] {
  const pieces = piecesOf(word, isProgram, names);
  if (word.length <= KEPT_WIDTH) return [{ kept: true, pieces }];
  const [value, syntax] = pieces.pop()!;
  const parts = value.split(/^ns\d_/.test(value) ? /(?<=\.)/ : /(?=\{)/);
  return parts.map((part, index) => ({
    kept: index > 0 || parts.length > 1 && part.length <= KEPT_WIDTH,
    pieces: index > 0 ? [[part, syntax]] : [...pieces, [part, syntax]],
    goesOn: index > 0,
  }));
}

export function readCommand(command: string): CommandRun[] {
  const words = command.match(WORD) ?? [];
  const names = commandWords();
  const runs: CommandRun[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const value = words[index + 1];
    const takesValue = word.startsWith('--') && !word.includes('=') && value !== undefined &&
      !OPTION.test(value) && word.length + 1 + value.length <= KEPT_WIDTH;
    if (takesValue) {
      runs.push({
        kept: true,
        pieces: [...piecesOf(word, false, names), [' '], ...piecesOf(value, false, names)],
      });
      index++;
    } else runs.push(...runsOf(word, index === 0 && !OPTION.test(word), names));
  }
  return runs;
}
