import type { Code, RootContent } from 'mdast';
import { join } from '@std/path';
import {
  extractFencedBlocks,
  type FencedBlock,
} from '../../../../.llm/tools/docs/snippet-extractor.ts';
import { pageAddress, typesAddress } from '../links.ts';
import { type Block, lineOf, type Page, visit } from '../page.ts';
import type { PassContext } from '../site.ts';
import { type CardContext, PageCards, type ShownSnippet } from './cards.ts';
import {
  type CheckCode,
  type CheckedSnippet,
  type CompilerError,
  oneLine,
  type Snippet,
} from './checker.ts';
import { colourLines, compareLines, markRange, readCommands, readFocus } from './lines.ts';
import { textOf } from './highlight.ts';
import type { CodeBlock, CodeFile, CodeLine, ExampleCase, TypeCard } from './model.ts';

/** The type check of a build. Without it, the pages have coloured code and no types. */
export interface CodeCheck {
  readonly check: CheckCode;
  readonly projectRoot: string;
  readonly exampleFiles: readonly string[];
}

/** What this pass needs from the build. A check of one page has nothing else. */
type CodeContext = Pick<
  PassContext,
  'repoRoot' | 'baseUrl' | 'version' | 'codeCheck' | 'problems'
>;

/** A block of code with everything that the author wrote about it. */
interface Sample {
  readonly node: Code;
  readonly notes: Readonly<Record<string, string>>;
  readonly name?: string;
  readonly kind: CodeFile['kind'];
  readonly focus: ReadonlySet<number>;
  readonly id: string;
  readonly snippet?: Snippet;
  checked?: CheckedSnippet;
}

const SHELLS = new Set(['bash', 'sh', 'console']);
const BRACE_LANGS = new Set(['ts', 'tsx', 'js', 'jsx', 'json', 'jsonc', 'css', 'cs', 'csharp']);

/**
 * Prepare the code blocks of every page: colours, types, file tabs, changes and error examples.
 *
 * One `role: code` block is one block on the page. With several files, it gets a tab for each one.
 */
export async function prepareCode(
  pages: readonly Page[],
  context: CodeContext,
): Promise<readonly Page[]> {
  // A guide names the symbols that it uses, but only a reference page explains them.
  const reference = pages.filter(({ key }) => key.startsWith('reference/'));
  const symbols = new Map(
    reference.flatMap((page) =>
      page.frontMatter.symbols.map((symbol) => [symbol, pageAddress(context.baseUrl, page.key)])
    ),
  );
  const prepared: Page[] = [];
  for (const page of pages) {
    prepared.push(await preparePage(page, context, (symbol) => symbols.get(symbol)));
  }
  return prepared;
}

async function preparePage(
  page: Page,
  context: CodeContext,
  pageOf: CardContext['pageOf'],
): Promise<Page> {
  const { codeCheck, repoRoot } = context;
  const samples = await readSamples(page, context);
  const typed = samples.filter(({ snippet }) => snippet);
  const result = codeCheck && typed.length > 0
    ? await codeCheck.check(typed.map(({ snippet }) => snippet!))
    : undefined;
  for (const [index, sample] of typed.entries()) {
    sample.checked = result?.snippets[index];
    if (sample.checked) reportErrors(page, sample, sample.checked, context);
  }
  const shown = typed.flatMap(({ snippet, checked, id }): ShownSnippet[] =>
    checked ? [{ snippet: snippet!, checked, id }] : []
  );
  const cards = new PageCards({
    repoRoot,
    projectRoot: codeCheck?.projectRoot ?? repoRoot,
    exampleFiles: codeCheck?.exampleFiles ?? [],
    pageOf,
  }, shown);
  const bySnippet = new Map(shown.map((one) => [one.snippet, cards.read(one)]));
  const types = cards.data();
  const data = types && typesAddress(context.baseUrl, page.key);

  const byNode = new Map(samples.map((sample) => [sample.node, sample]));
  const linesOf = (sample: Sample): CodeLine[] => {
    const { snippet, node, kind, name, focus, id } = sample;
    // Commands, signatures and the examples of the home page are short, so they have no numbers
    // and no marks.
    const isSource = kind === 'file' && name !== 'Signature' && page.frontMatter.type !== 'home';
    const names = snippet ? bySnippet.get(snippet)?.names : undefined;
    const tokens = colourLines(node.value, node.lang ?? '', names);
    const lines = kind === 'terminal'
      ? readCommands(tokens)
      : tokens.map((line, index): CodeLine => ({
        tokens: line,
        ...(isSource ? { number: index + 1 } : {}),
      }));
    return lines.map((line, index) => ({
      ...line,
      ...(isSource && focus.has(index + 1) ? { focus: true } : {}),
      ...(cards.anchors.has(`${id}-${index + 1}`) ? { id: `${id}-${index + 1}` } : {}),
    }));
  };
  const build = (group: readonly Sample[]): CodeBlock => {
    const own: TypeCard[] = group.flatMap(({ snippet }) =>
      snippet ? bySnippet.get(snippet)?.cards ?? [] : []
    );
    const [first] = group;
    const common = { id: first.id, cards: own, ...(data ? { data } : {}) };
    const file = (sample: Sample): CodeFile => ({
      kind: sample.kind,
      name: sample.name,
      language: sample.node.lang ?? 'text',
      lines: linesOf(sample),
    });
    if (first.notes.version) {
      const [before, after] = group;
      const lines = compareLines(linesOf(before), linesOf(after), ({ tokens }) => textOf(tokens));
      return {
        ...common,
        type: 'changes',
        versions: [before.notes.version, after.notes.version],
        file: {
          ...file(after),
          lines: lines.map(({ line: { number: _, ...line }, change }) => ({
            ...line,
            ...(change ? { change } : {}),
          })),
        },
      };
    }
    if (first.notes.case) {
      return { ...common, type: 'cases', name: first.name, cases: group.map(buildCase) };
    }
    return { ...common, type: 'files', files: group.map(file) };
  };
  const buildCase = (sample: Sample): ExampleCase => {
    const { checked, notes } = sample;
    const error = notes.error ? findExpected(checked, notes.error) : undefined;
    const lines = linesOf(sample).map((line, index): CodeLine => {
      const number = index + 1 + (checked?.offset ?? 0);
      if (!error || error.line !== index) return { ...line, number };
      return {
        ...line,
        number,
        change: 'wrong',
        tokens: markRange(
          line.tokens,
          error.from ?? 0,
          error.to ?? 0,
          ([text, syntax = '', card = 0]) => [text, syntax, card, true],
        ),
      };
    });
    return {
      label: notes.case,
      lines,
      ...(error
        ? {
          error: {
            line: error.line!,
            message: error.message.split('\n')[0],
            ...(notes.cause ? { cause: notes.cause } : {}),
          },
        }
        : {}),
    };
  };

  const attach = (nodes: readonly RootContent[]): RootContent[] =>
    nodes.map((node): RootContent => {
      if (node.type === 'code') {
        const sample = byNode.get(node);
        return sample ? withBlock(sample.node, build([sample])) : node;
      }
      if ('children' in node && Array.isArray(node.children)) {
        return {
          ...node,
          children: attach(node.children as readonly RootContent[]),
        } as RootContent;
      }
      return node;
    });

  const blocks = page.blocks.map((block): Block => {
    if (block.role !== 'code') {
      return { ...block, nodes: attach(block.nodes) };
    }
    const group = block.nodes.flatMap((node) =>
      node.type === 'code' && byNode.get(node) ? [byNode.get(node)!] : []
    );
    if (group.length === 0) return block;
    if (!isComplete(page, group, context)) return block;
    const [first] = group;
    return {
      ...block,
      nodes: block.nodes.flatMap((node): RootContent[] => {
        if (node === first.node) return [withBlock(first.node, build(group))];
        return node.type === 'code' ? [] : [node];
      }),
    };
  });
  return {
    ...page,
    ...(types ? { types } : {}),
    // The home page has no place for the line with the last check.
    blocks: result && page.frontMatter.type !== 'home'
      ? addCheck(blocks, result.day, context.version)
      : blocks,
  };
}

function withBlock(node: Code, block: CodeBlock): Code {
  const { notes: _, ...data } = node.data ?? {};
  return { ...node, data: { ...data, block } };
}

/** Put the day of the check above the links to the next pages, or at the end. */
function addCheck(blocks: readonly Block[], day: string, version: string): readonly Block[] {
  const next = blocks.findIndex(({ role }) => role === 'next');
  const at = next < 0 ? blocks.length : next;
  const node: Code = { type: 'code', value: '', data: { block: { type: 'check', day, version } } };
  return blocks.toSpliced(at, 0, { role: 'code', line: 1, notes: {}, nodes: [node] });
}

/** Read the code of a page. The shared extractor decides which blocks the compiler reads. */
async function readSamples(page: Page, context: CodeContext): Promise<Sample[]> {
  const { problems, repoRoot } = context;
  const nodes: { node: Code; role: string; instead?: string }[] = [];
  for (const { role, nodes: content } of page.blocks) {
    let firstCase: string | undefined;
    visit(content, (node) => {
      if (node.type !== 'code') return;
      nodes.push({ node, role, instead: firstCase });
      if (node.data?.notes?.case) firstCase ??= node.value;
    });
  }
  if (nodes.length === 0) return [];
  let fences: readonly FencedBlock[] = [];
  try {
    fences = extractFencedBlocks(await Deno.readTextFile(join(repoRoot, page.file)), page.file);
  } catch (error) {
    const [, line, message] = /:(\d+): ([\s\S]*)$/.exec(String(error)) ?? [, '1', String(error)];
    problems.add(page.file, Number(line), `${message}. Correct the first line of the block.`);
    return [];
  }
  return nodes.map(({ node, role, instead }, index): Sample => {
    const fence = fences.find(({ openingLine }) => openingLine === lineOf(node));
    const notes = node.data?.notes ?? {};
    const isShell = SHELLS.has(node.lang ?? '');
    const kind = role === 'result' ? 'output' : isShell ? 'terminal' : 'file';
    const name = notes.file?.replace(/ \([^)]*\)$/, '') ?? (isShell ? 'Terminal' : undefined);
    const isChecked = fence?.compilationExtension !== undefined && !fence.exemptionReason &&
      kind === 'file';
    return {
      node,
      notes,
      ...(kind === 'output' ? { name: notes.label } : { name }),
      kind,
      focus: readLines(page, node, notes.focus, notes['point at'], isShell, context),
      id: `code-${index + 1}`,
      ...(isChecked
        ? {
          snippet: {
            ...(name && /\.tsx?$/.test(name) ? { file: name } : {}),
            text: node.value,
            extension: fence.compilationExtension!,
            ...(name === 'Signature' ? { symbol: findSymbol(page, node, context) } : {}),
            ...(instead === undefined ? {} : { instead }),
            ...(notes.error ? { expected: notes.error } : {}),
          },
        }
        : {}),
    };
  });
}

/** The function that a block named "Signature" declares, with its module from the front matter. */
function findSymbol(page: Page, node: Code, { problems }: CodeContext): Snippet['symbol'] {
  const name = /^(?:export )?(?:async )?function (\w+)/.exec(node.value)?.[1];
  const symbol = page.frontMatter.symbols.find((symbol) => symbol.endsWith(`#${name}`));
  if (name && symbol) return { module: symbol.slice(0, symbol.indexOf('#')), name };
  problems.add(
    page.file,
    lineOf(node) + 1,
    'A signature needs a function whose name is in the field "symbols" of the front matter. Add ' +
      `"@netscript/…#${name ?? 'name'}" to the field, or give the block the name of its file.`,
  );
  return undefined;
}

function readLines(
  page: Page,
  node: Code,
  note: string | undefined,
  pointAt: string | undefined,
  isShell: boolean,
  { problems }: CodeContext,
): ReadonlySet<number> {
  if (note === undefined) return new Set();
  const focus = readFocus(note);
  const lines = node.value.split('\n');
  const count = lines.length;
  if (!focus || ![...focus].every((line) => line >= 1 && line <= count)) {
    problems.add(
      page.file,
      lineOf(node),
      `The note "focus: ${note}" does not name lines of this block, which has ${count}. Write ` +
        '"line 4", "lines 4 to 9" or "lines 4 and 9".',
    );
    return new Set();
  }
  if (pointAt && ![...focus].some((line) => lines[line - 1].includes(pointAt))) {
    const found = lines.findIndex((line) => line.includes(pointAt)) + 1;
    const hint = found > 0
      ? ` It appears on line ${found}.`
      : ' It does not appear in this code block.';
    problems.add(
      page.file,
      lineOf(node),
      `The note "focus: ${note}" does not include "point at: ${pointAt}".${hint}`,
    );
  }
  // Check each contiguous focused span for split shell continuations or shifted brace blocks.
  const sorted = [...focus].sort((a, b) => a - b);
  for (let start = 0; start < sorted.length;) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    const first = sorted[start];
    const last = sorted[end];
    if (isShell) {
      if (first > 1 && lines[first - 2].trimEnd().endsWith('\\')) {
        problems.add(
          page.file,
          lineOf(node),
          `The note "focus: ${note}" starts mid-command on line ${first} after a line continuation.`,
        );
      }
      if (lines[last - 1].trimEnd().endsWith('\\')) {
        problems.add(
          page.file,
          lineOf(node),
          `The note "focus: ${note}" ends on line ${last} with a trailing "\\". Include the continued lines.`,
        );
      }
    } else if (
      BRACE_LANGS.has((node.lang ?? '').toLowerCase()) &&
      !hasBalancedBraces(lines.slice(first - 1, last))
    ) {
      problems.add(
        page.file,
        lineOf(node),
        `The note "focus: ${note}" splits a brace block across lines ${first} to ${last}.`,
      );
    }
    start = end + 1;
  }
  return focus;
}

/** True when `{` and `}` stay balanced across a focused code span (ignoring strings and comments). */
function hasBalancedBraces(lines: readonly string[]): boolean {
  let depth = 0;
  let quote: '"' | "'" | '`' | undefined;
  let blockComment = false;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];
      if (blockComment) {
        if (ch === '*' && next === '/') {
          blockComment = false;
          i++;
        }
        continue;
      }
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = undefined;
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === '/' && next === '*') {
        blockComment = true;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth < 0) return false;
      }
    }
  }
  return depth === 0;
}

function reportErrors(
  page: Page,
  { node, snippet }: Sample,
  checked: CheckedSnippet,
  { problems }: CodeContext,
): void {
  // The first line of the code is below the fence.
  const start = lineOf(node) + 1;
  const { expected } = snippet!;
  const matched = expected ? findExpected(checked, expected) : undefined;
  if (expected && !matched) {
    problems.add(
      page.file,
      start,
      `The compiler does not report ${expected} in this block. Correct the code, or remove the ` +
        'note "error".',
    );
  }
  for (const error of checked.errors) {
    if (error === matched) continue;
    problems.add(page.file, start + (error.line ?? 0), oneLine(error.message));
  }
}

function findExpected(
  checked: CheckedSnippet | undefined,
  code: string,
): CompilerError | undefined {
  return checked?.errors.find(({ line, message }) =>
    line !== undefined && message.startsWith(`${code} `)
  );
}

/** Several blocks in one place are files, two versions of a file or cases of an example. */
function isComplete(
  page: Page,
  group: readonly Sample[],
  { problems }: CodeContext,
): boolean {
  const report = ({ node }: Sample, message: string): false => {
    problems.add(page.file, lineOf(node), message);
    return false;
  };
  const count = (note: string) => group.filter(({ notes }) => notes[note]).length;
  if (count('version') > 0 && (group.length !== 2 || count('version') !== 2)) {
    return report(
      group[0],
      'A change needs two blocks, each with a note "version" such as "Stable".',
    );
  }
  if (count('case') > 0 && (group.length < 2 || count('case') !== group.length)) {
    return report(
      group[0],
      'An example with cases needs at least two blocks, each with a note "case".',
    );
  }
  if (count('version') + count('case') > 0 || group.length === 1) return true;
  const unnamed = group.find(({ name }, index) =>
    !name || group.findIndex((other) => other.name === name) !== index
  );
  return !unnamed || report(unnamed, 'Each file of a block needs its own name in a note "file".');
}
