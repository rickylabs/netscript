/** Reads what the preview of a link shows: one section of a page of the documentation. */
import {
  firstSentences,
  idOf,
  piecesOf,
  plain,
  type Section,
  titleOf,
} from '@registry/lib/link-preview/read.ts';
import type { Syntax } from '../../../content/code/highlight.ts';
import { readCommand } from '../../command.ts';
import type { CodePiece } from '../../model.ts';
import { pieceClass } from '../../syntax.ts';

const CODE_LINES = 8;
/** A sample of up to this many lines is shown whole. */
const WHOLE_LINES = 10;
/** Fewer lines than this do not end at an empty line. */
const LEAST_LINES = 4;
/** One command says little without the sentence about it. */
const ALONE_LINES = 3;
const HEADING = /^H[1-6]$/;

/**
 * The section that a link leads to, with the lines that show it best or with its sentences. Its
 * place is the name of the page, and for a link to a whole page the chapter of the page.
 */
export function readSection(page: Document, link: HTMLAnchorElement): Section | undefined {
  const { hash } = link;
  const heading = hash ? page.getElementById(idOf(hash)) : page.querySelector('main h1');
  if (!heading) return undefined;
  const trail = [...page.querySelectorAll('[aria-label=Breadcrumb] > *')]
    .map((step) => plain(step).replace(/^\/\s*/, ''));
  const parts: Element[] = [];
  for (let part = heading.nextElementSibling; part; part = part.nextElementSibling) {
    if (HEADING.test(part.tagName)) break;
    parts.push(part);
  }
  const head = {
    place: trail.at(hash ? -1 : -2) ?? '',
    title: titleOf(heading),
  };
  // A page starts with a sentence about itself. A section shows its code, when it has some.
  const hasCode = hash !== '' && !link.hasAttribute('data-words');
  const source = hasCode ? first(parts, 'pre > code') : undefined;
  if (source) {
    const code = bestLines(codeLinesOf(source), namesIn(link, heading, first(parts, 'p')));
    if (code.length >= ALONE_LINES) return { ...head, code: painted(code) };
    const about = first(parts, 'p', plain(link)) ?? first(parts, 'p');
    if (code.length > 0) {
      return { ...head, code: painted(code), text: firstSentences(piecesOf(about)) };
    }
  }
  const block = first(parts, 'p, table');
  if (block?.matches('table')) return { ...head, ...firstColumn(block) };
  const text = firstSentences(piecesOf(block));
  return text && { ...head, text };
}

/** The first element of this kind that has the word. Notes and folded parts are not the section. */
function first(parts: readonly Element[], selector: string, word = ''): Element | undefined {
  return parts
    .flatMap((part) => part.matches(selector) ? [part] : [...part.querySelectorAll(selector)])
    .find((found) => !found.closest('aside, blockquote, details') && has(found, word));
}

function has(element: Element, word: string): boolean {
  const text = plain(element);
  return text !== '' && text.includes(word);
}

/** The code of the page as lines, with the kind of each piece. */
function codeLinesOf(code: Element): CodePiece[][] {
  const lines: CodePiece[][] = [[]];
  const walker = code.ownerDocument.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let owner = node.parentElement;
    let kind: string | undefined;
    while (owner && owner !== code && !kind) {
      kind = /(?:^|\s)code-([a-z]+)/.exec(owner.className)?.[1];
      owner = owner.parentElement;
    }
    for (const [index, text] of (node.textContent ?? '').split('\n').entries()) {
      if (index > 0) lines.push([]);
      if (text) lines.at(-1)!.push(kind ? [text, kind as Syntax] : [text]);
    }
  }
  return lines;
}

/** The lines with the classes of their colours. */
const painted = (lines: readonly (readonly CodePiece[])[]): Section['code'] =>
  lines.map((line) => line.map(([text, kind]) => [text, pieceClass(kind)]));

const textOf = (line: readonly CodePiece[]) => line.map(([text]) => text).join('');

/** The names that the link, the heading and the first sentences speak about. */
function namesIn(link: Element, heading: Element, sentences: Element | undefined): string[] {
  const inText = (element: Element) => plain(element).match(/\b[a-z]+[A-Z]\w*/g) ?? [];
  const inCode = (element: Element | undefined) =>
    [...element?.querySelectorAll('code') ?? []].map((code) => code.textContent ?? '')
      .filter((text) => !text.includes('/'))
      .map((text) => /[A-Za-z_$][\w$]*/.exec(text)?.[0] ?? '');
  return [
    ...inCode(link),
    ...inText(link),
    ...inText(heading),
    ...inCode(heading),
    ...inCode(sentences),
  ].filter((name) => name.length > 2);
}

const isComment = (text: string) => /^\s*(?:\/\/|\/?\*|#(?!!))/.test(text);
const indentOf = (text: string) => /^ */.exec(text)![0].length;

/** Lines that belong together: the whole sample, or those where one of the names is used. */
function bestLines(lines: readonly CodePiece[][], names: readonly string[]): CodePiece[][] {
  const texts = lines.map(textOf);
  const last = texts.findLastIndex((text) => text.trim());
  const from = firstStatement(texts);
  const whole = withComment(from, texts);
  if (last - whole < WHOLE_LINES) return atTheEdge(lines.slice(whole, last + 1));
  const start = names.map((name) => statementWith(name, texts, from))
    .find((at) => at !== undefined && last - at + 1 >= LEAST_LINES) ?? from;
  // The next part starts behind an empty line or with a comment.
  const next = texts.findIndex((text, at) =>
    at >= start + LEAST_LINES && (!text.trim() || isComment(text))
  );
  const end = Math.min(last + 1, start + CODE_LINES, next < 0 ? Infinity : next);
  return atTheEdge(lines.slice(start, end));
}

/** Without the space that all lines start with. */
function atTheEdge(shown: readonly CodePiece[][]): CodePiece[][] {
  const indent = Math.min(...shown.map(textOf).filter((text) => text.trim()).map(indentOf));
  return Number.isFinite(indent) ? shown.map((line) => withoutIndent(line, indent)) : [];
}

/** The comment right above a statement belongs to it. */
function withComment(statement: number, texts: readonly string[]): number {
  let at = statement;
  while (at > 0 && isComment(texts[at - 1])) at--;
  return at;
}

/** The line behind the imports and the first comments. */
function firstStatement(texts: readonly string[]): number {
  let at = 0;
  for (; at < texts.length - 1; at++) {
    if (/^import\b/.test(texts[at])) {
      while (at < texts.length - 1 && !/\bfrom\s|^import\s+['"]/.test(texts[at])) at++;
    } else if (texts[at].trim() && texts[at] !== '---' && !isComment(texts[at])) break;
  }
  return at;
}

/** The line that uses the name, or the start of its statement when that is a few lines above. */
function statementWith(name: string, texts: readonly string[], from: number): number | undefined {
  const word = new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`);
  const line = texts.findIndex((text, at) => at >= from && !isComment(text) && word.test(text));
  if (line < 0) return undefined;
  let start = line;
  for (let at = line - 1; at >= from && line - at < LEAST_LINES; at--) {
    if (texts[at].trim() && indentOf(texts[at]) < indentOf(texts[start])) start = at;
  }
  return start;
}

function withoutIndent(line: readonly CodePiece[], indent: number): CodePiece[] {
  let rest = indent;
  return line.flatMap(([text, kind]): CodePiece[] => {
    const cut = Math.min(rest, text.length);
    rest -= cut;
    const kept = text.slice(cut);
    return kept ? [kind ? [kept, kind] : [kept]] : [];
  });
}

/** What a table is about: the names in its first column. Commands and functions are code. */
function firstColumn(table: Element): Pick<Section, 'code' | 'text'> {
  const cells = [...table.querySelectorAll('tbody tr > :first-child')];
  if (cells.every((cell) => cell.querySelector('code'))) {
    return {
      code: painted(
        cells.slice(0, CODE_LINES).map((cell) =>
          readCommand(plain(cell)).flatMap(({ pieces, goesOn }, index) =>
            goesOn || index === 0 ? pieces : [[' '] as const, ...pieces]
          )
        ),
      ),
    };
  }
  return { text: cells.map(plain).join(', ') };
}
