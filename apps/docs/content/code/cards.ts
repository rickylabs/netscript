import { basename, fromFileUrl, relative } from '@std/path';
import type { CheckedSnippet, Snippet, TypedName } from './checker.ts';
import { colourLines, type LineName } from './lines.ts';
import type { Definition, TypeCard, TypeData } from './model.ts';
import { formatSignature } from './signature.ts';

const SOURCE_URL = 'https://github.com/rickylabs/netscript/blob/next/docs/content/_example/';
const DEFINITION_LINES = 7;

/** Where the cards of a page find the definitions. */
export interface CardContext {
  readonly repoRoot: string;
  /** Root of the example project, and the files that the documentation adds to it. */
  readonly projectRoot: string;
  readonly exampleFiles: readonly string[];
  /** Address of the page that explains a symbol such as `@netscript/sdk/client#safe`. */
  readonly pageOf: (symbol: string) => string | undefined;
}

/** A block of the page with the result of its check. */
export interface ShownSnippet {
  readonly snippet: Snippet;
  readonly checked: CheckedSnippet;
  /** Start of the anchors of its lines. */
  readonly id: string;
}

/** The type cards of one page. Two names with the same card share it. */
export class PageCards {
  readonly #context: CardContext;
  readonly #shown: readonly ShownSnippet[];
  readonly #numbers = new Map<string, number>();
  readonly #definitions = new Map<string, number>();
  readonly #excerpts: Definition[] = [];
  readonly #types: Record<number, TypeData['types'][number]> = {};
  /** Anchors of the lines that a card links to. */
  readonly anchors: Set<string> = new Set();

  constructor(context: CardContext, shown: readonly ShownSnippet[]) {
    this.#context = context;
    this.#shown = shown;
  }

  /** The names of a block and the cards that no block before it has used. */
  read(shown: ShownSnippet): { names: LineName[]; cards: TypeCard[] } {
    const cards: TypeCard[] = [];
    const names = shown.checked.names.map((name) => {
      const card = this.#createCard(shown, name);
      const key = JSON.stringify(card);
      let id = this.#numbers.get(key);
      if (id === undefined) {
        id = this.#numbers.size + 1;
        this.#numbers.set(key, id);
        const { full, ...rest } = card;
        cards.push({ id, ...rest, ...(full ? { more: true } : {}) });
        if (full) this.#types[id] = full;
      }
      return { line: name.line, column: name.column, length: name.text.length, card: id };
    });
    return { names, cards };
  }

  /** What the browser loads later. */
  data(): TypeData | undefined {
    const types = this.#types;
    if (this.#excerpts.length === 0 && Object.keys(types).length === 0) return undefined;
    return { types, definitions: this.#excerpts };
  }

  #createCard(
    shown: ShownSnippet,
    name: TypedName,
  ): Omit<TypeCard, 'id' | 'more'> & { full?: TypeCard['signature'] } {
    const { signature, docs } = readHover(name.hover);
    const { text, full } = formatSignature(signature);
    return {
      name: name.text,
      signature: colourLines(text, 'ts'),
      ...(full ? { full: colourLines(full, 'ts') } : {}),
      ...(docs ? { docs } : {}),
      ...this.#findSource(shown, name, signature),
    };
  }

  /** Name the place of the definition, and link to the page, line or file that shows it. */
  #findSource(
    { snippet, checked }: ShownSnippet,
    { text, line, uri, target }: TypedName,
    signature: string,
  ): Pick<TypeCard, 'source' | 'href' | 'definition'> {
    const path = uri.startsWith('file:') ? fromFileUrl(uri) : uri;
    const file = below(this.#context.projectRoot, path);
    const npm = /.*\/(?:node_modules|registry\.npmjs\.org)\/((?:@[^/]+\/)?[^/@]+)/.exec(path)?.[1];
    if (npm) return { source: npm, href: `https://www.npmjs.com/package/${npm}` };
    if (file !== undefined) {
      const here = this.#shown.find((other) =>
        other.checked.file === file && target >= other.checked.offset &&
        target < other.checked.offset + other.snippet.text.split('\n').length
      );
      const source = here && !here.snippet.file
        ? here.snippet.symbol?.module ?? 'This page'
        : basename(file) === 'mod.ts'
        ? file
        : basename(file);
      if (here) {
        if (here.snippet === snippet && target === line + checked.offset) return { source };
        const anchor = `${here.id}-${target - here.checked.offset + 1}`;
        this.anchors.add(anchor);
        return { source, href: `#${anchor}` };
      }
      if (file.includes('.generated/')) return { source };
      return { source, definition: this.#excerpt(file, target) };
    }
    const directory = below(`${this.#context.repoRoot}/packages`, path)?.split('/')[0];
    if (directory) {
      const source = importOf(snippet.text, text) ?? snippet.symbol?.module ??
        `@netscript/${directory}`;
      const page = this.#context.pageOf(`${source}#${text}`);
      if (page) return { source, href: page };
      // A package page exists for an exported name, but not for a member of a type.
      if (!/^(?:\(alias\)|const|function|class|interface|type|enum)\b|^\(alias\)/.test(signature)) {
        return { source };
      }
      const [scope, name, ...entry] = source.split('/');
      const docs = entry.length ? `${entry.join('/')}/` : '';
      return { source, href: `https://jsr.io/${scope}/${name}/doc/${docs}~/${text}` };
    }
    const jsr = /jsr\.io\/(@[^/]+\/[^/]+)/.exec(path)?.[1];
    if (jsr) return { source: jsr, href: `https://jsr.io/${jsr}` };
    return { source: /lib\.(?:es|decorators)/.test(path) ? 'JavaScript' : 'Web API' };
  }

  #excerpt(file: string, line: number): number {
    const key = `${file}:${line}`;
    const known = this.#definitions.get(key);
    if (known !== undefined) return known;
    const source = Deno.readTextFileSync(`${this.#context.projectRoot}/${file}`);
    const lines = cutDefinition(source.split('\n').slice(line));
    const tokens = colourLines(lines.join('\n'), 'ts');
    const id = this.#excerpts.push({
      file,
      ...(this.#context.exampleFiles.includes(file) ? { href: SOURCE_URL + file } : {}),
      lines: tokens,
    }) - 1;
    this.#definitions.set(key, id);
    return id;
  }
}

/** Split the text of an editor into the type and the first sentence of the documentation. */
export function readHover(hover: string): { signature: string; docs?: string } {
  const [, signature = '', text = ''] = /^```\w*\n([\s\S]*?)\n```([\s\S]*)$/.exec(hover) ?? [];
  const paragraph = text.trim().split(/\n\s*\n|\n\s*```|\n\s*[-*#|]/)[0]
    .replace(/\s+/g, ' ')
    .replace(/\*\*|\{@link\w* ([^}|]*)[^}]*\}|\[([^\]]+)\]\([^)]*\)/g, '$1$2')
    .trim();
  // A paragraph such as "*@param* `name`" describes a part of the type.
  if (!paragraph || /^\*@/.test(paragraph)) return { signature };
  const sentence = /^.*?[.!?](?=\s|$)/.exec(paragraph)?.[0] ?? paragraph;
  return { signature, docs: sentence.replace(/:$/, '.') };
}

/** The specifier from which a block imports a name. */
export function importOf(source: string, name: string): string | undefined {
  for (const [, names, from] of source.matchAll(/import\s([^;]*?)\sfrom\s+['"]([^'"]+)['"]/g)) {
    if (names.match(/[\w$]+/g)?.includes(name)) return from;
  }
  return undefined;
}

/** Keep the lines of a definition up to the end of its brackets. */
function cutDefinition(lines: readonly string[]): string[] {
  const indent = /^\s*/.exec(lines[0])![0].length;
  let level = 0;
  let end = 0;
  for (; end < Math.min(lines.length, DEFINITION_LINES); end++) {
    for (const bracket of lines[end].match(/[([{]|[)\]}]/g) ?? []) {
      level += /[([{]/.test(bracket) ? 1 : -1;
    }
    const next = lines[end + 1] ?? '';
    // A call on the next line, such as `.route(…)`, still belongs to the definition.
    if (level <= 0 && !/^\s*\./.test(next)) break;
  }
  return lines.slice(0, end + 1).map((line) =>
    line.slice(Math.min(indent, /^\s*/.exec(line)![0].length)).trimEnd()
  );
}

/** Path below a folder, or `undefined` outside of it. */
function below(folder: string, path: string): string | undefined {
  const inside = relative(folder, path).replaceAll('\\', '/');
  return inside.startsWith('..') || inside.startsWith('/') ? undefined : inside;
}
