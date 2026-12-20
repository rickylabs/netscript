import { join } from '@std/path';
import { encode, EXAMPLE_DIR, type ExampleProject, hash } from './example-project.ts';
import { LanguageServer } from './language-server.ts';
import { readNames } from './names.ts';
import { placeBlock, type PlacedBlock, placeSignature } from './place.ts';

/** A block of TypeScript on a page. */
export interface Snippet {
  /** Path of its file in the example project. Without one, the block is a file of its own. */
  readonly file?: string;
  readonly text: string;
  readonly extension: 'ts' | 'tsx';
  /** The block is the signature of this function, as its module exports it. */
  readonly symbol?: { readonly module: string; readonly name: string };
  /** The block is another state of this code and stands in its place. */
  readonly instead?: string;
  /** The compiler has to reject the block with this code, such as "TS2345". */
  readonly expected?: string;
}

/** A message of the compiler. `line` starts at 0 in the block, and is missing outside of it. */
export interface CompilerError {
  readonly line?: number;
  /** The error, with one more reason in each line below it. */
  readonly message: string;
  /** The code that is wrong, as columns in the line. */
  readonly from?: number;
  readonly to?: number;
}

/** A name of a block with the text that an editor shows for it. */
export interface TypedName {
  readonly text: string;
  readonly line: number;
  readonly column: number;
  readonly hover: string;
  /** Address of the file with the definition, with its line from 0. */
  readonly uri: string;
  readonly target: number;
}

export interface CheckedSnippet {
  readonly errors: readonly CompilerError[];
  readonly names: readonly TypedName[];
  /** Path of the file in the example project that the compiler read. */
  readonly file: string;
  /** First line of the block in its file, from 0. */
  readonly offset: number;
}

export interface CheckedPage {
  readonly snippets: readonly CheckedSnippet[];
  /** Day on which the compiler read the page, such as "2026-12-19". */
  readonly day: string;
}

/** Checks the blocks of one page, in their order on the page. */
export type CheckCode = (snippets: readonly Snippet[]) => Promise<CheckedPage>;

/** Compiles the blocks of the pages inside the example project. */
export class CodeChecker implements AsyncDisposable {
  readonly #project: ExampleProject;
  readonly #cacheDir: string;
  #server: Promise<LanguageServer> | undefined;

  constructor(project: ExampleProject, cacheDir: string) {
    this.#project = project;
    this.#cacheDir = cacheDir;
  }

  /** Read the result of the same blocks from the cache, or ask the compiler. */
  async check(snippets: readonly Snippet[]): Promise<CheckedPage> {
    const key = await hash([encode(this.#project.version), encode(JSON.stringify(snippets))]);
    const file = join(this.#cacheDir, `${key}.json`);
    const cached = await Deno.readTextFile(file).catch(() => undefined);
    if (cached) return JSON.parse(cached);
    const page = { snippets: await this.#compile(snippets), day: today() };
    // A page with an error stops the build, so its next build has to ask again.
    if (
      page.snippets.every(({ errors }, index) => errors.length === 0 || snippets[index].expected)
    ) {
      await Deno.mkdir(this.#cacheDir, { recursive: true });
      await Deno.writeTextFile(file, JSON.stringify(page));
    }
    return page;
  }

  /** Stop the build when a file of the example project does not compile. */
  async checkProject(): Promise<void> {
    const passed = join(this.#cacheDir, `${this.#project.version}.passed`);
    if (await Deno.stat(passed).then(() => true, () => false)) return;
    const server = await this.#start();
    const { root, files } = this.#project;
    for (const file of files) server.write(file, await Deno.readTextFile(join(root, file)));
    const errors = await Promise.all(files.map((file) => readErrors(server, file)));
    for (const file of files) server.close(file);
    const found = files.flatMap((file, index) =>
      errors[index].map(({ start, message }) =>
        `${EXAMPLE_DIR}/${file}:${start.line + 1} ${oneLine(message)}`
      )
    );
    if (found.length > 0) {
      const count = found.length === 1 ? '1 error' : `${found.length} errors`;
      throw new Error(
        `The example project of the documentation has ${count}. Correct each line below and ` +
          `build again.\n${found.join('\n')}`,
      );
    }
    await Deno.mkdir(this.#cacheDir, { recursive: true });
    await Deno.writeTextFile(passed, today());
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await (await this.#server)?.[Symbol.asyncDispose]();
  }

  #start(): Promise<LanguageServer> {
    return this.#server ??= LanguageServer.start(this.#project.root);
  }

  async #compile(snippets: readonly Snippet[]): Promise<CheckedSnippet[]> {
    if (snippets.length === 0) return [];
    const server = await this.#start();
    const blocks = snippets.map((snippet, index) => ({
      index,
      snippet,
      file: snippet.file ?? `snippets/block-${index}.${snippet.extension}`,
    }));
    // A block on a page can build on the block above it, so the page keeps its state of each file.
    const texts = new Map<string, string>();
    const checked: CheckedSnippet[] = [];
    let waiting = blocks;
    while (waiting.length > 0) {
      // The compiler reads all files of a round at once. The next block of a file has to wait.
      const round = waiting.filter(({ file }, at) =>
        waiting.findIndex((other) => other.file === file) === at
      );
      const placed = await Promise.all(round.map(async ({ index, snippet, file }) => {
        const saved = await Deno.readTextFile(join(this.#project.root, file))
          .catch(() => undefined);
        const place = placeSnippet(snippet, texts.get(file) ?? saved) ??
          placeSnippet(snippet, saved);
        if (place) {
          server.write(file, place.text);
          if (!snippet.expected) texts.set(file, place.text);
        }
        return { index, snippet, file, place };
      }));
      await Promise.all(placed.map(async ({ index, snippet, file, place }) => {
        const message = `This block does not match any part of ${file}. Show lines of this file, ` +
          'or show the complete file.';
        checked[index] = place
          ? await readSnippet(server, file, snippet, place)
          : { errors: [{ message }], names: [], file, offset: 0 };
      }));
      waiting = waiting.filter((block) => !round.includes(block));
    }
    for (const { file } of blocks) server.close(file);
    return checked;
  }
}

function placeSnippet({ text, instead, symbol }: Snippet, file?: string): PlacedBlock | undefined {
  if (symbol) return placeSignature(text, symbol.name, symbol.module);
  if (instead === undefined) return placeBlock(text, file);
  const placed = placeBlock(instead, file);
  if (!placed) return undefined;
  const end = placed.start + instead.length;
  return { ...placed, text: placed.text.slice(0, placed.start) + text + placed.text.slice(end) };
}

async function readSnippet(
  server: LanguageServer,
  file: string,
  { text, symbol }: Snippet,
  placed: PlacedBlock,
): Promise<CheckedSnippet> {
  const lines = text.split('\n');
  const columnOf = (line: number) => line === 0 ? placed.column : 0;
  const errors = (await readErrors(server, file)).map(({ start, end, message }): CompilerError => {
    const line = start.line - placed.line;
    if (line >= lines.length && symbol) {
      return { message: `${message} The signature differs from ${symbol.module}.` };
    }
    if (line < 0 || line >= lines.length) {
      return { message: `${message} The error is in line ${start.line + 1} of ${file}.` };
    }
    const from = start.character - columnOf(line);
    const to = end.line === start.line ? end.character - columnOf(line) : lines[line].length;
    return { line, message, from, to };
  });
  const names = await Promise.all(
    readNames(text).map(async (name) => {
      const position = {
        line: name.line + placed.line,
        character: name.column + columnOf(name.line),
      };
      const [hover, definition] = await Promise.all([
        server.hover(file, position),
        server.definition(file, position),
      ]);
      return hover?.startsWith('```')
        ? { ...name, hover, uri: definition?.uri ?? '', target: definition?.line ?? 0 }
        : undefined;
    }),
  );
  return {
    errors,
    names: names.filter((name) => name !== undefined),
    file,
    offset: placed.line,
  };
}

/** The errors of a file with their code. Hints of the editor do not count. */
async function readErrors(server: LanguageServer, file: string) {
  return (await server.diagnostics(file))
    .filter(({ severity }) => severity === undefined || severity === 1)
    .map(({ code, message, range }) => ({
      ...range,
      message: `${typeof code === 'number' ? `TS${code} [ERROR]: ` : ''}${message}`,
    }));
}

/** A message with all its reasons in one line. */
export function oneLine(message: string): string {
  return message.split('\n').map((reason) => reason.trim()).join(' ');
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
