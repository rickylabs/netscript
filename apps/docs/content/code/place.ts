/** A block inside the complete text of its file. */
export interface PlacedBlock {
  readonly text: string;
  /** Line and column in `text` where the block starts. Both start at 0. */
  readonly line: number;
  readonly column: number;
  /** The same place as a number of characters. */
  readonly start: number;
}

interface Word {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const WORD =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|\$\{(?:[^{}]|\{[^{}]*\})*\}|[^`\\])*`|[\p{L}_$][\p{L}\p{N}_$]*|\d[\w.]*|=>|\S/gu;

const FIRST = { line: 0, column: 0, start: 0 };

const DECLARATION = new Set([
  'class',
  'const',
  'enum',
  'function',
  'interface',
  'let',
  'namespace',
  'type',
  'var',
]);

/**
 * Put a block into the file that it shows.
 *
 * A page shows a whole file or a part of it. The compiler needs the whole file, so a part goes to
 * the place of the same code in `file`. When the page shows another state of that code, the part
 * replaces the declarations with the same names. Returns `undefined` when neither exists.
 */
export function placeBlock(block: string, file: string | undefined): PlacedBlock | undefined {
  const words = readWords(block);
  const isFile = /^(?:import|export)\b/m.test(block);
  if (file === undefined) return { text: block, ...FIRST };
  const fileWords = readWords(file);
  const range = findSameCode(words, fileWords) ??
    (/^import\b/m.test(block) ? undefined : findDeclarations(words, fileWords));
  if (range) {
    const before = file.slice(0, range.start);
    return {
      text: before + block + file.slice(range.end),
      line: before.split('\n').length - 1,
      column: before.length - before.lastIndexOf('\n') - 1,
      start: before.length,
    };
  }
  return isFile ? { text: block, ...FIRST } : undefined;
}

/** Types of the language, which no module exports. */
const BUILT_IN = new Set([
  'Awaited',
  'Exclude',
  'Extract',
  'NonNullable',
  'Omit',
  'Parameters',
  'Partial',
  'Pick',
  'PromiseLike',
  'Readonly',
  'ReadonlyArray',
  'Record',
  'Required',
  'ReturnType',
]);

/**
 * Put the signature of a function into a file that compares it with the function of its module.
 *
 * The last line assigns the function to the type of the signature. It fails when a call that the
 * signature allows is wrong.
 */
export function placeSignature(signature: string, name: string, module: string): PlacedBlock {
  const words = readWords(signature);
  const own = readTypeParameters(words);
  const names = new Set(
    words.map(({ text }) => text).filter((text) =>
      /^\p{Lu}/u.test(text) && !BUILT_IN.has(text) && !(text in globalThis) && !own.has(text)
    ),
  );
  // `async` is no part of a type.
  const declared = signature.replace(/^(export )?async /, (start) => ' '.repeat(start.length));
  const before = `import type { ${[...names].join(', ')} } from '${module}';\ndeclare `;
  return {
    text: `${before}${declared}\nexport const check: typeof ${name} = ` +
      `null! as typeof import('${module}').${name};\n`,
    line: 1,
    column: 'declare '.length,
    start: before.length,
  };
}

/** `T` and `U` of a signature that starts with `function name<T extends object, U = T>(`. */
function readTypeParameters(words: readonly Word[]): ReadonlySet<string> {
  const names = new Set<string>();
  const open = words.findIndex(({ text }) => /^[<(]$/.test(text));
  let level = 0;
  for (const [index, { text }] of words.slice(open).entries()) {
    if (/^[<([{]$/.test(text)) level++;
    else if (/^[>)\]}]$/.test(text)) level--;
    else if (level === 1 && /^[<,]$/.test(words[open + index - 1].text)) names.add(text);
    if (level === 0) break;
  }
  return names;
}

function readWords(source: string): Word[] {
  return [...source.matchAll(WORD)].map(({ 0: text, index }) => ({
    text,
    start: index,
    end: index + text.length,
  }));
}

/** Find the same words in the same order. Spaces, line breaks and trailing commas may differ. */
function findSameCode(
  block: readonly Word[],
  file: readonly Word[],
): { start: number; end: number } | undefined {
  for (let first = 0; first < file.length; first++) {
    let [at, next] = [first, 0];
    while (next < block.length && at < file.length) {
      if (block[next].text === file[at].text) [at, next] = [at + 1, next + 1];
      else if (isTrailingComma(block, next)) next++;
      else if (at > first && isTrailingComma(file, at)) at++;
      else break;
    }
    if (next === block.length) return { start: file[first].start, end: file[at - 1].end };
  }
  return undefined;
}

function isTrailingComma(words: readonly Word[], index: number): boolean {
  return words[index].text === ',' && /^[)\]}>]?$/.test(words[index + 1]?.text ?? '');
}

/** The range in `file` from the first to the last declaration whose name the block declares. */
function findDeclarations(
  block: readonly Word[],
  file: readonly Word[],
): { start: number; end: number } | undefined {
  const replaced = new Map(readDeclarations(file).map((found) => [found.name, found]));
  const found = readDeclarations(block, 0)
    .map(({ name }) => replaced.get(name))
    .filter((declaration) => declaration !== undefined);
  if (found.length === 0) return undefined;
  return {
    start: Math.min(...found.map(({ start }) => start)),
    end: Math.max(...found.map(({ end }) => end)),
  };
}

interface Declaration {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/** Every named statement and property, or only those at `depth`. Outer ones win over inner ones. */
function readDeclarations(words: readonly Word[], depth?: number): Declaration[] {
  const found: Declaration[] = [];
  let level = 0;
  for (const [index, word] of words.entries()) {
    if (/^[([{]$/.test(word.text)) level++;
    else if (/^[)\]}]$/.test(word.text)) level--;
    if (depth !== undefined && level !== depth) continue;
    const previous = words[index - 1]?.text;
    if (DECLARATION.has(word.text) && previous !== '.') {
      let first = index;
      while (/^(?:export|default|declare|async)$/.test(words[first - 1]?.text ?? '')) first--;
      const end = endOfStatement(words, index);
      const name = words[index + 1]?.text ?? '';
      // `const { a, b: c } = …` declares more than one name.
      const names = /^[{[]$/.test(name)
        ? words.slice(index + 2, closeOf(words, index + 1)).map(({ text }) => text)
        : [name];
      for (const declared of names.filter((text) => /^[\p{L}_$]/u.test(text))) {
        found.push({ name: declared, start: words[first].start, end });
      }
    } else if (
      words[index + 1]?.text === ':' && /^[\p{L}_$]/u.test(word.text) &&
      (previous === undefined || /^[{,;]$/.test(previous) || previous.startsWith('//'))
    ) {
      found.push({ name: word.text, start: word.start, end: endOfProperty(words, index) });
    }
  }
  return found.reverse();
}

function closeOf(words: readonly Word[], open: number): number {
  let level = 0;
  for (let index = open; index < words.length; index++) {
    if (/^[([{]$/.test(words[index].text)) level++;
    else if (/^[)\]}]$/.test(words[index].text) && --level === 0) return index;
  }
  return words.length - 1;
}

function endOfStatement(words: readonly Word[], index: number): number {
  const hasBody = /^(?:class|enum|function|interface|namespace)$/.test(words[index].text);
  for (let at = index; at < words.length; at++) {
    if (words[at].text === ';') return words[at].end;
    if (/^[([{]$/.test(words[at].text)) {
      const body = words[at].text === '{' && hasBody;
      at = closeOf(words, at);
      if (body) return words[at].end;
    }
  }
  return words.at(-1)!.end;
}

function endOfProperty(words: readonly Word[], index: number): number {
  for (let at = index; at < words.length; at++) {
    if (words[at].text === ',') return words[at].end;
    if (/^[)\]}]$/.test(words[at].text)) return words[at - 1].end;
    if (/^[([{]$/.test(words[at].text)) at = closeOf(words, at);
  }
  return words.at(-1)!.end;
}
