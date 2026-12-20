/** A name in a piece of code. `line` and `column` start at 0. */
export interface Name {
  readonly text: string;
  readonly line: number;
  readonly column: number;
}

const PIECE =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`|[\p{L}_$][\p{L}\p{N}_$]*|\d[\w.]*/gu;

const KEYWORDS = new Set(
  ('as async await break case catch class const continue debugger declare default delete do else ' +
    'enum export extends false finally for from function if implements import in infer instanceof ' +
    'interface keyof let namespace new null of package private protected public readonly return ' +
    'satisfies static super switch this throw true try type typeof undefined using var void while ' +
    'yield any bigint boolean never number object string symbol unknown')
    .split(' '),
);

/** Find the names in TypeScript. Text, comments and the words of the language are no names. */
export function readNames(source: string): Name[] {
  const starts = [0];
  for (const { index } of source.matchAll(/\n/g)) starts.push(index + 1);
  return findNames(source, 0, source.length).map(({ text, index }) => {
    const line = starts.findLastIndex((start) => start <= index);
    return { text, line, column: index - starts[line] };
  });
}

function findNames(
  source: string,
  from: number,
  to: number,
): { text: string; index: number }[] {
  const names: { text: string; index: number }[] = [];
  const piece = new RegExp(PIECE);
  piece.lastIndex = from;
  for (let found = piece.exec(source); found && found.index < to; found = piece.exec(source)) {
    const [text] = found;
    if (text === '`') {
      const { end, expressions } = readTemplate(source, found.index);
      for (const [start, stop] of expressions) names.push(...findNames(source, start, stop));
      piece.lastIndex = end;
    } else if (/^[\p{L}_$]/u.test(text) && !isKeyword(source, found.index, text)) {
      names.push({ text, index: found.index });
    }
  }
  return names;
}

/** A word of the language is a name after a dot and before the colon of an object. */
function isKeyword(source: string, index: number, word: string): boolean {
  if (!KEYWORDS.has(word)) return false;
  return source[index - 1] !== '.' && !/^\??:/.test(source.slice(index + word.length));
}

/** The end of a template string and the places of its expressions. */
function readTemplate(
  source: string,
  start: number,
): { end: number; expressions: [number, number][] } {
  const expressions: [number, number][] = [];
  let index = start + 1;
  while (index < source.length && source[index] !== '`') {
    if (source[index] === '\\') index += 2;
    else if (source.startsWith('${', index)) {
      const from = index + 2;
      let level = 1;
      for (index = from; index < source.length && level > 0; index++) {
        if (source[index] === '`') index = readTemplate(source, index).end - 1;
        else if (source[index] === '{') level++;
        else if (source[index] === '}') level--;
      }
      expressions.push([from, index - 1]);
    } else index++;
  }
  return { end: index + 1, expressions };
}
