/**
 * check-readme-standard.ts - F-25 unified README conformance gate.
 *
 * Enforces Doctrine Chapter 13 (AP-35 / F-25) and F-9 permission documentation across workspace
 * READMEs.
 *
 * Publishable units (`packages/<pkg>` and `plugins/<plugin>` where sibling `deno.json`/`deno.jsonc`
 * does not set `"publish": false`) MUST have a `README.md` and satisfy every rule:
 *   1. Valid sibling manifest `name` starting with `@netscript/`, matching H1 `# @netscript/<name>`.
 *   2. Non-empty opening tagline paragraph directly between H1 and the first H2 (<= 250 UTF-8 bytes,
 *      <= 60 words, no leftover template placeholders).
 *   3. `## Install` (or `## Installation`) containing a `deno add` command for
 *      `jsr:@netscript/<name>` with no hardcoded numeric `@netscript/*` version pin (`@0.x`,
 *      `@^1.x`, etc.; `@<version>` placeholder allowed).
 *   4. `## Quick example` or `## Quick start` with at least one closed, non-empty fenced code block.
 *   5. `## Permissions` or `## Required permissions` with meaningful non-placeholder body (F-9).
 *   6. `## Docs` or `## Documentation` with at least one visible Markdown link and zero raw
 *      `docs/site/` paths in non-code prose or links.
 *
 * Universal rules (applied to publishable AND non-publishable workspace READMEs, including
 * `publish: false` packages such as `packages/bench`, `apps/<app>/README.md`,
 * `tools/<tool>/README.md`, and `resources/examples/<ex>/README.md`):
 *   7. Zero unclosed fenced code blocks.
 *   8. Zero bare GitHub issue/PR references (`#N` or `owner/repo#N`) in visible prose.
 *   9. Zero malformed GFM pipe tables (outer-pipe or pipe-delimited, including in blockquotes).
 *  10. Zero broken or root-escaping relative file links (when checked against disk).
 *
 * Soft warning (non-blocking): README word count > 2,500 words (`readme-length`).
 *
 * Usage:
 *   deno run --frozen --no-prompt --allow-read .llm/tools/validation/check-readme-standard.ts [paths...] [--pretty] [--json] [--help]
 *
 * Exit codes: 0 = all conform; 1 = at least one non-conformant (or empty default scan); 2 = bad usage.
 * Read-only: safe as a CI gate (--allow-read only).
 */

import { expandGlob } from 'jsr:@std/fs@1/expand-glob';
import { parse as parseJsonc } from 'jsr:@std/jsonc@1';
import { dirname, relative, resolve } from 'jsr:@std/path@1';
import { DESCRIPTION_MAX_BYTES, taglineBytes } from './check-jsr-tagline-length.ts';

export const OPENER_MAX_WORDS = 60;
export const README_WARN_WORDS = 2500;

const DEFAULT_README_GLOBS = [
  'packages/*/README.md',
  'plugins/*/README.md',
  'apps/*/README.md',
  'tools/**/README.md',
  'resources/examples/*/README.md',
] as const;

const PUBLISHABLE_MANIFEST_GLOBS = [
  'packages/*/deno.json',
  'packages/*/deno.jsonc',
  'plugins/*/deno.json',
  'plugins/*/deno.jsonc',
] as const;

const DEFAULT_EXCLUDES = [
  '**/node_modules/**',
  '**/.generated/**',
  '**/_site/**',
  '**/_plan/**',
] as const;

export interface ReadmeViolation {
  readonly rule: string;
  readonly message: string;
  readonly line?: number;
}

export interface ReadmeWarning {
  readonly rule: string;
  readonly message: string;
}

export interface ValidateReadmeOptions {
  /** Expected JSR package name from sibling `deno.json` (e.g. `@netscript/fresh`). */
  readonly expectedName?: string;
  /**
   * Whether JSR publishable rules apply. Defaults to `true` so direct callers such as
   * `publish-readiness.ts` enforce the full publishable contract.
   */
  readonly publishable?: boolean;
}

export interface UnitResult {
  readonly path: string;
  readonly scope: 'publishable' | 'internal';
  readonly ok: boolean;
  readonly violations: readonly ReadmeViolation[];
  readonly warnings: readonly ReadmeWarning[];
}

interface Args {
  paths: string[];
  pretty: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const paths: string[] = [];
  let pretty = false;
  let json = false;
  let help = false;
  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--pretty') pretty = true;
    else if (arg === '--json') json = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg.startsWith('--')) {
      console.error('Unknown flag: ' + arg);
      Deno.exit(2);
    } else paths.push(arg);
  }
  return { paths, pretty, json, help };
}

const HELP = [
  'check-readme-standard.ts - F-25 unified README conformance gate.',
  '',
  'Usage:',
  '  deno run --frozen --no-prompt --allow-read .llm/tools/validation/check-readme-standard.ts [paths...] [flags]',
  '',
  'Arguments:',
  '  paths     One or more README.md paths.',
  '            Default: every publishable packages/*/plugins/* manifest plus existing',
  '            packages/*/README.md, plugins/*/README.md, apps/*/README.md,',
  '            tools/**/README.md, resources/examples/*/README.md.',
  '',
  'Flags:',
  '  --pretty  Human-readable output.',
  '  --json    Emit a JSON report (takes precedence over --pretty).',
  '  --help    Show this help.',
  '',
  'Publishable unit rules (packages/* and plugins/* unless deno.json sets "publish": false):',
  "  1. Sibling manifest name '@netscript/<name>' and matching H1 '# @netscript/<name>'.",
  `  2. Non-empty tagline between H1 and first H2 (<= ${DESCRIPTION_MAX_BYTES} UTF-8 bytes, <= ${OPENER_MAX_WORDS} words).`,
  "  3. '## Install' with 'deno add ... jsr:@netscript/<name>' and no numeric @netscript/* pin.",
  "  4. '## Quick example' or '## Quick start' with a closed, non-empty fenced code block.",
  "  5. '## Permissions' or '## Required permissions' with meaningful non-placeholder body (F-9).",
  "  6. '## Docs' or '## Documentation' with a visible Markdown link and zero 'docs/site/' paths.",
  '',
  'Universal rules (publishable and internal workspace READMEs):',
  '  7. Zero unclosed fenced code blocks.',
  '  8. Zero bare GitHub issue/PR references (#N or owner/repo#N) in visible prose.',
  '  9. Zero malformed GFM pipe tables.',
  ' 10. Zero broken or repository-escaping relative file links.',
  '',
  `Advisory warnings (non-blocking): README word count > ${README_WARN_WORDS} words.`,
  '',
  'Exit: 0 = all conform; 1 = non-conformant README or empty default scan; 2 = bad usage.',
].join('\n');

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface ScannedLine {
  readonly lineNumber: number;
  readonly raw: string;
  /** Content with leading blockquote markers stripped (`> `). */
  readonly content: string;
  readonly blockquoteDepth: number;
  /** HTML comments masked with spaces; fences/indented code cleared; inline code preserved. */
  readonly structure: string;
  /** HTML comments, fences, indented code, and inline code spans all masked with spaces. */
  readonly prose: string;
  readonly inFence: boolean;
  readonly fenceBoundary: boolean;
  readonly fenceId: number;
  readonly inIndentedCode: boolean;
}

interface ScannedDocument {
  readonly lines: readonly ScannedLine[];
  readonly closedFenceIds: ReadonlySet<number>;
  readonly fenceBodyLines: ReadonlyMap<number, number>;
  readonly unclosedFenceLine: number | null;
}

function stripBlockquotePrefix(line: string): { depth: number; content: string } {
  let depth = 0;
  let rest = line;
  while (true) {
    const m = /^ {0,3}> ?(.*)$/.exec(rest);
    if (!m) break;
    depth++;
    rest = m[1];
  }
  return { depth, content: rest };
}

function isAsciiPunctuation(ch: string): boolean {
  return /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/.test(ch);
}

function isListItemStart(content: string): boolean {
  return /^\s*(?:[-+*]|\d{1,9}[.)])(?:\s+|$)/.test(content);
}

function isAtxHeadingLine(content: string): boolean {
  return /^ {0,3}#{1,6}(?:\s|$)/.test(content);
}

function parseFenceOpener(content: string): { char: string; len: number } | null {
  const m = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(content);
  if (!m) return null;
  const marker = m[2];
  const info = m[3];
  if (marker[0] === '`' && info.includes('`')) return null;
  return { char: marker[0], len: marker.length };
}

function isFenceCloser(content: string, fenceChar: string, fenceLen: number): boolean {
  const m = /^(\s*)(`{3,}|~{3,})\s*$/.exec(content);
  if (!m) return false;
  return m[2][0] === fenceChar && m[2].length >= fenceLen;
}

/**
 * Find whether an inline code span opened with `delimLen` backticks at `(lineIdx, charIdx)` has a
 * matching closing delimiter within the same paragraph (stopping at blank lines, ATX headings, or
 * fence markers).
 */
function hasClosingCodeSpanInParagraph(
  contents: readonly string[],
  startLine: number,
  startCol: number,
  delimLen: number,
): boolean {
  for (let li = startLine; li < contents.length; li++) {
    const line = contents[li];
    if (li > startLine) {
      if (line.trim().length === 0) return false;
      if (isAtxHeadingLine(line) || parseFenceOpener(line) !== null) return false;
    }
    let i = li === startLine ? startCol : 0;
    while (i < line.length) {
      if (line[i] === '`') {
        let run = 1;
        while (i + run < line.length && line[i + run] === '`') run++;
        if (run === delimLen) return true;
        i += run;
        continue;
      }
      i++;
    }
  }
  return false;
}

/** Check whether a closing `-->` exists anywhere from `(startLine, startCol)` onward. */
function hasClosingHtmlComment(
  contents: readonly string[],
  startLine: number,
  startCol: number,
): boolean {
  for (let li = startLine; li < contents.length; li++) {
    const from = li === startLine ? startCol : 0;
    if (contents[li].indexOf('-->', from) !== -1) return true;
  }
  return false;
}

/**
 * Single-pass left-to-right lexical scanner tracking fenced code blocks, indented code blocks,
 * HTML comments, and multi-line inline code spans together.
 */
function scanMarkdown(text: string): ScannedDocument {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  const stripped = rawLines.map(stripBlockquotePrefix);
  const contents = stripped.map((s) => s.content);

  const lines: ScannedLine[] = [];
  const closedFenceIds = new Set<number>();
  const fenceBodyLines = new Map<number, number>();

  let fenceChar = '';
  let fenceLen = 0;
  let fenceId = 0;
  let fenceStartLine = 0;
  let fenceBqDepth = 0;

  let inHtmlComment = false;
  let codeSpanDelimLen = 0;
  let inListContext = false;
  let prevBlankOrIndented = true;

  for (let li = 0; li < rawLines.length; li++) {
    const raw = rawLines[li];
    const { depth: bqDepth, content } = stripped[li];

    // If inside an open fenced code block, only a matching closer exits it.
    if (fenceChar) {
      // A drop in blockquote depth closes an open blockquote fence per CommonMark.
      if (bqDepth < fenceBqDepth) {
        closedFenceIds.add(fenceId);
        fenceChar = '';
        fenceLen = 0;
        fenceBqDepth = 0;
      } else if (isFenceCloser(content, fenceChar, fenceLen)) {
        closedFenceIds.add(fenceId);
        const closedId = fenceId;
        fenceChar = '';
        fenceLen = 0;
        fenceBqDepth = 0;
        lines.push({
          lineNumber: li + 1,
          raw,
          content,
          blockquoteDepth: bqDepth,
          structure: '',
          prose: '',
          inFence: true,
          fenceBoundary: true,
          fenceId: closedId,
          inIndentedCode: false,
        });
        prevBlankOrIndented = false;
        continue;
      } else {
        if (content.trim().length > 0) {
          fenceBodyLines.set(fenceId, (fenceBodyLines.get(fenceId) ?? 0) + 1);
        }
        lines.push({
          lineNumber: li + 1,
          raw,
          content,
          blockquoteDepth: bqDepth,
          structure: '',
          prose: '',
          inFence: true,
          fenceBoundary: false,
          fenceId,
          inIndentedCode: false,
        });
        continue;
      }
    }

    // Paragraph boundary resets any runaway inline code span.
    if (content.trim().length === 0) {
      codeSpanDelimLen = 0;
      if (!inHtmlComment) {
        prevBlankOrIndented = true;
      }
      lines.push({
        lineNumber: li + 1,
        raw,
        content,
        blockquoteDepth: bqDepth,
        structure: '',
        prose: '',
        inFence: false,
        fenceBoundary: false,
        fenceId: 0,
        inIndentedCode: false,
      });
      continue;
    }

    // Track list context so list-indented fences and continuation paragraphs are not misread as
    // indented code blocks.
    if (!inHtmlComment && codeSpanDelimLen === 0) {
      if (isListItemStart(content)) {
        inListContext = true;
      } else if (!/^(?: {2,}|\t)/.test(content)) {
        inListContext = false;
      }

      // Check for fenced code block opener before indented code so list-indented fences work.
      const opener = parseFenceOpener(content);
      if (opener !== null) {
        fenceChar = opener.char;
        fenceLen = opener.len;
        fenceId++;
        fenceStartLine = li + 1;
        fenceBqDepth = bqDepth;
        lines.push({
          lineNumber: li + 1,
          raw,
          content,
          blockquoteDepth: bqDepth,
          structure: '',
          prose: '',
          inFence: true,
          fenceBoundary: true,
          fenceId,
          inIndentedCode: false,
        });
        prevBlankOrIndented = false;
        continue;
      }

      // Indented code block: 4+ leading spaces or a leading tab after a blank line outside lists.
      if (prevBlankOrIndented && !inListContext && /^(?: {4,}|\t)/.test(content)) {
        lines.push({
          lineNumber: li + 1,
          raw,
          content,
          blockquoteDepth: bqDepth,
          structure: '',
          prose: '',
          inFence: false,
          fenceBoundary: false,
          fenceId: 0,
          inIndentedCode: true,
        });
        prevBlankOrIndented = true;
        continue;
      }
    }

    // Left-to-right character scan tracking HTML comments and inline code spans together.
    let structure = '';
    let prose = '';
    let i = 0;
    while (i < content.length) {
      if (inHtmlComment) {
        const end = content.indexOf('-->', i);
        if (end === -1) {
          const spanLen = content.length - i;
          structure += ' '.repeat(spanLen);
          prose += ' '.repeat(spanLen);
          i = content.length;
        } else {
          const spanLen = end + 3 - i;
          structure += ' '.repeat(spanLen);
          prose += ' '.repeat(spanLen);
          inHtmlComment = false;
          i = end + 3;
        }
        continue;
      }

      if (codeSpanDelimLen > 0) {
        if (content[i] === '`') {
          let run = 1;
          while (i + run < content.length && content[i + run] === '`') run++;
          const seg = content.slice(i, i + run);
          structure += seg;
          prose += ' '.repeat(run);
          if (run === codeSpanDelimLen) codeSpanDelimLen = 0;
          i += run;
          continue;
        }
        structure += content[i];
        prose += ' ';
        i++;
        continue;
      }

      // Backslash escapes apply outside code spans and HTML comments.
      if (content[i] === '\\' && i + 1 < content.length && isAsciiPunctuation(content[i + 1])) {
        const pair = content.slice(i, i + 2);
        structure += pair;
        prose += pair;
        i += 2;
        continue;
      }

      // Inline code span opener (checked BEFORE HTML comments so `` `<!--` `` never opens one).
      if (content[i] === '`') {
        let run = 1;
        while (i + run < content.length && content[i + run] === '`') run++;
        if (hasClosingCodeSpanInParagraph(contents, li, i + run, run)) {
          codeSpanDelimLen = run;
          const seg = content.slice(i, i + run);
          structure += seg;
          prose += ' '.repeat(run);
        } else {
          const seg = content.slice(i, i + run);
          structure += seg;
          prose += seg;
        }
        i += run;
        continue;
      }

      // HTML comment opener (only opens if a matching `-->` exists later in the document).
      if (content.startsWith('<!--', i) && hasClosingHtmlComment(contents, li, i + 4)) {
        inHtmlComment = true;
        structure += '    ';
        prose += '    ';
        i += 4;
        continue;
      }

      structure += content[i];
      prose += content[i];
      i++;
    }

    lines.push({
      lineNumber: li + 1,
      raw,
      content,
      blockquoteDepth: bqDepth,
      structure,
      prose,
      inFence: false,
      fenceBoundary: false,
      fenceId: 0,
      inIndentedCode: false,
    });
    prevBlankOrIndented = false;
  }

  return {
    lines,
    closedFenceIds,
    fenceBodyLines,
    unclosedFenceLine: fenceChar ? fenceStartLine : null,
  };
}

interface SectionEntry {
  readonly heading: string;
  readonly lines: ScannedLine[];
}

/** Split visible top-level H2 sections using `structure` lines (ignoring comments & code fences). */
function extractSections(doc: ScannedDocument): Map<string, SectionEntry> {
  const sections = new Map<string, SectionEntry>();
  let current: SectionEntry | null = null;

  for (const entry of doc.lines) {
    if (!entry.inFence && !entry.inIndentedCode && entry.blockquoteDepth === 0) {
      const m = /^ {0,3}##\s+(.+?)\s*$/.exec(entry.structure);
      if (m) {
        const heading = m[1]
          .replace(/\s*<a\s+[^>]*><\/a>\s*$/i, '')
          .replace(/\s*#+\s*$/, '')
          .trim()
          .toLowerCase();
        const existing = sections.get(heading);
        if (existing) {
          current = existing;
        } else {
          current = { heading, lines: [] };
          sections.set(heading, current);
        }
        continue;
      }
    }
    if (current !== null) current.lines.push(entry);
  }
  return sections;
}

function getSection(sections: Map<string, SectionEntry>, ...names: string[]): SectionEntry | null {
  for (const name of names) {
    const entry = sections.get(name.toLowerCase());
    if (entry !== undefined) return entry;
  }
  return null;
}

function isSkippableTaglineHeaderLine(line: string): boolean {
  if (line.startsWith('#')) return true;
  if (/^(?:---+|\*\*\*+|===+)\s*$/.test(line)) return true;
  const withoutBadges = line
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .trim();
  return withoutBadges.length === 0;
}

function flattenInlineMarkdown(text: string): string {
  return text.replace(/\*\*/g, '').replace(/`/g, '').replace(/\*/g, '').trim();
}

/**
 * Extract the opening tagline paragraph strictly between the H1 and the first H2, ignoring HTML
 * comments, fences, horizontal rules, and badge-only lines.
 */
function extractLeadTaglineBetweenH1AndH2(doc: ScannedDocument): string {
  let seenH1 = false;
  const paragraph: string[] = [];

  for (const entry of doc.lines) {
    if (entry.inFence || entry.inIndentedCode) {
      if (paragraph.length > 0) break;
      continue;
    }
    const line = entry.structure.trim();
    if (!seenH1) {
      if (entry.blockquoteDepth === 0 && /^#\s+/.test(line)) seenH1 = true;
      continue;
    }
    if (entry.blockquoteDepth === 0 && /^##\s+/.test(line)) break;

    if (paragraph.length === 0) {
      if (line.length === 0 || isSkippableTaglineHeaderLine(line)) continue;
      paragraph.push(line);
      continue;
    }
    if (line.length === 0) break;
    paragraph.push(line);
  }

  return flattenInlineMarkdown(paragraph.join(' '));
}

function endsWithUnescapedPipe(line: string): boolean {
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith('|')) return false;
  let backslashes = 0;
  for (let i = trimmed.length - 2; i >= 0 && trimmed[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 0;
}

function hasUnescapedPipe(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) {
      i++;
      continue;
    }
    if (line[i] === '|') return true;
  }
  return false;
}

/** Split a GFM table row (with or without outer pipes) into trimmed cells per GFM §4.10 escaping. */
function splitGfmTableCells(row: string): string[] {
  let inner = row.trim();
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (endsWithUnescapedPipe(inner)) inner = inner.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      cur += inner[i] + inner[i + 1];
      i++;
      continue;
    }
    if (inner[i] === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += inner[i];
  }
  cells.push(cur.trim());
  return cells;
}

const GFM_TABLE_SEP_CELL_RE = /^:?-{1,}:?$/;
const HARDCODED_NETSCRIPT_VERSION_RE = /(?:jsr:)?@netscript\/[a-z0-9-]+@[\^~>=<]*\d/i;
// Aligned with F-21 (`copy-policy.ts:322`) plus `owner/repo#N` references.
const ISSUE_REF_LEAK_RE =
  /(?:\b[a-z0-9_.-]+\/[a-z0-9_.-]+#\d{1,5}\b|(?<![\w/&]|\b(?:UAX|UTS|UTR|PKCS)[ -]?)#\d{1,5}(?![\da-fA-F\w]))/giu;
const RAW_DOCS_SITE_RE = /(?<![\w.-])(?:\.\.\/)*docs\/site\//;
const PLACEHOLDER_TOKEN_RE =
  /<(?:pkg|symbol|One-line purpose[^>]*|Declare required Deno permissions[^>]*)>/i;

interface ExtractedLink {
  readonly lineNumber: number;
  readonly rawTarget: string;
}

/** Extract inline Markdown link targets and reference definitions from masked `prose` lines. */
function extractMarkdownLinkTargets(doc: ScannedDocument): ExtractedLink[] {
  const targets: ExtractedLink[] = [];
  for (const entry of doc.lines) {
    if (entry.inFence || entry.inIndentedCode) continue;
    const line = entry.prose;
    if (!line.trim()) continue;

    // Inline links/images: [label](target "optional title") or [label](<target>)
    let i = 0;
    while (i < line.length) {
      const openParen = line.indexOf('](', i);
      if (openParen === -1) break;
      const start = openParen + 2;
      let cursor = start;
      while (cursor < line.length && /\s/.test(line[cursor])) cursor++;
      if (cursor >= line.length) break;

      if (line[cursor] === '<') {
        const endAngle = line.indexOf('>', cursor + 1);
        if (endAngle !== -1) {
          const target = line.slice(cursor + 1, endAngle).trim();
          if (target) targets.push({ lineNumber: entry.lineNumber, rawTarget: target });
          i = endAngle + 1;
          continue;
        }
      }

      let depth = 0;
      let end = cursor;
      while (end < line.length) {
        const ch = line[end];
        if (ch === '\\' && end + 1 < line.length) {
          end += 2;
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
          if (depth === 0) break;
          depth--;
        } else if (/\s/.test(ch) && depth === 0) {
          break;
        }
        end++;
      }
      const target = line.slice(cursor, end).trim();
      if (target) targets.push({ lineNumber: entry.lineNumber, rawTarget: target });
      i = Math.max(end, start + 1);
    }

    // Reference-style link definitions: [label]: target "optional title" (excluding footnotes `[^1]:`).
    if (!/^\s{0,3}\[\^[^\]]+\]:/.test(line)) {
      const refMatch = /^\s{0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/.exec(line);
      if (refMatch) {
        const target = (refMatch[1] ?? refMatch[2] ?? '').trim();
        if (target) targets.push({ lineNumber: entry.lineNumber, rawTarget: target });
      }
    }
  }
  return targets;
}

/**
 * Strip balanced `](url "title")` destinations (retaining `[label]`), reference link definition
 * lines (excluding footnotes), and HTML tags/attributes (`<a href="#123">`) from a prose line.
 */
function stripLinkDestinationsAndHtmlTags(line: string): string {
  if (!/^\s{0,3}\[\^[^\]]+\]:/.test(line) && /^\s{0,3}\[[^\]]+\]:\s*\S+/.test(line)) {
    return '';
  }

  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === ']' && i + 1 < line.length && line[i + 1] === '(') {
      out += ']';
      let cursor = i + 2;
      let depth = 1;
      let inDoubleQuote = false;
      let inSingleQuote = false;
      while (cursor < line.length && depth > 0) {
        const ch = line[cursor];
        if (ch === '\\' && cursor + 1 < line.length) {
          cursor += 2;
          continue;
        }
        if (ch === '"' && !inSingleQuote) inDoubleQuote = !inDoubleQuote;
        else if (ch === "'" && !inDoubleQuote) inSingleQuote = !inSingleQuote;
        else if (!inDoubleQuote && !inSingleQuote) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
        cursor++;
      }
      i = cursor;
      continue;
    }
    out += line[i];
    i++;
  }

  return out.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
}

function isSeparatorRow(line: string): boolean {
  if (!hasUnescapedPipe(line)) return false;
  const cells = splitGfmTableCells(line);
  return cells.length >= 2 && cells.every((c) => GFM_TABLE_SEP_CELL_RE.test(c));
}

/**
 * Validate GFM tables (outer-pipe and pipe-delimited, including inside blockquotes) using masked
 * `structure` lines.
 */
function validateTables(doc: ScannedDocument): ReadmeViolation[] {
  const violations: ReadmeViolation[] = [];
  const entries = doc.lines;
  let i = 0;

  while (i < entries.length) {
    const entry = entries[i];
    if (entry.inFence || entry.inIndentedCode) {
      i++;
      continue;
    }
    const line = entry.structure.trim();
    if (!line) {
      i++;
      continue;
    }

    const startsWithPipe = line.startsWith('|');
    const next = i + 1 < entries.length ? entries[i + 1] : null;
    const nextLine = next && !next.inFence && !next.inIndentedCode &&
        next.blockquoteDepth === entry.blockquoteDepth
      ? next.structure.trim()
      : '';
    const nextIsDelimiter = nextLine.length > 0 && isSeparatorRow(nextLine);
    const isOuterPipeTableStart = startsWithPipe &&
      (nextLine.startsWith('|') || nextIsDelimiter || !endsWithUnescapedPipe(line));
    const isBorderlessTableStart = !startsWithPipe && hasUnescapedPipe(line) && nextIsDelimiter;

    if (!isOuterPipeTableStart && !isBorderlessTableStart) {
      i++;
      continue;
    }

    const bqDepth = entry.blockquoteDepth;
    const headerHasOuterPipes = startsWithPipe && endsWithUnescapedPipe(line);
    const block: { lineNumber: number; text: string; startsPipe: boolean; endsPipe: boolean }[] =
      [];

    let j = i;
    while (j < entries.length) {
      const cur = entries[j];
      if (cur.inFence || cur.inIndentedCode || cur.blockquoteDepth !== bqDepth) break;
      const text = cur.structure.trim();
      if (!text) break;
      if (!text.startsWith('|') && !hasUnescapedPipe(text)) break;
      block.push({
        lineNumber: cur.lineNumber,
        text,
        startsPipe: text.startsWith('|'),
        endsPipe: endsWithUnescapedPipe(text),
      });
      j++;
    }

    if (block.length === 1) {
      if (block[0].startsPipe && !block[0].endsPipe) {
        violations.push({
          rule: 'malformed-table',
          line: block[0].lineNumber,
          message: `line ${block[0].lineNumber}: pipe table row does not end with '|'`,
        });
      }
      i = j;
      continue;
    }

    const headerCols = splitGfmTableCells(block[0].text).length;
    if (block[0].startsPipe && !block[0].endsPipe) {
      violations.push({
        rule: 'malformed-table',
        line: block[0].lineNumber,
        message: `line ${block[0].lineNumber}: pipe table header row does not end with '|'`,
      });
    }

    const sepRow = block[1];
    const sepCells = splitGfmTableCells(sepRow.text);
    const sepOuterMismatch = headerHasOuterPipes && (!sepRow.startsPipe || !sepRow.endsPipe);
    if (
      sepOuterMismatch ||
      sepCells.length !== headerCols ||
      !sepCells.every((c) => GFM_TABLE_SEP_CELL_RE.test(c))
    ) {
      violations.push({
        rule: 'malformed-table',
        line: sepRow.lineNumber,
        message:
          `line ${sepRow.lineNumber}: table separator row is invalid or column count mismatches header (${headerCols} cols)`,
      });
    }

    for (let k = 2; k < block.length; k++) {
      const row = block[k];
      if (headerHasOuterPipes && (!row.startsPipe || !row.endsPipe)) {
        violations.push({
          rule: 'malformed-table',
          line: row.lineNumber,
          message: `line ${row.lineNumber}: pipe table row missing leading or trailing '|'`,
        });
        continue;
      }
      if (row.startsPipe && !row.endsPipe) {
        violations.push({
          rule: 'malformed-table',
          line: row.lineNumber,
          message: `line ${row.lineNumber}: pipe table row does not end with '|'`,
        });
        continue;
      }
      const cols = splitGfmTableCells(row.text).length;
      if (cols !== headerCols) {
        violations.push({
          rule: 'malformed-table',
          line: row.lineNumber,
          message:
            `line ${row.lineNumber}: table row has ${cols} column(s), expected ${headerCols}`,
        });
      }
    }

    i = j;
  }

  return violations;
}

/**
 * Pure synchronous structural & hygiene validation for a README document.
 *
 * When `options.publishable` is `true` (default), enforces the full JSR publishable README standard
 * plus universal hygiene checks (`unclosed-fence`, `issue-ref-leak`, `malformed-table`).
 * When `options.publishable` is `false`, enforces universal hygiene checks only.
 */
export function validateReadmeStandard(
  text: string,
  options: ValidateReadmeOptions = {},
): ReadmeViolation[] {
  const publishable = options.publishable ?? true;
  const expectedName = options.expectedName;
  const violations: ReadmeViolation[] = [];
  const doc = scanMarkdown(text);

  // Universal: unclosed fenced code blocks hide subsequent checks if allowed.
  if (doc.unclosedFenceLine !== null) {
    violations.push({
      rule: 'unclosed-fence',
      line: doc.unclosedFenceLine,
      message: `line ${doc.unclosedFenceLine}: fenced code block is never closed`,
    });
  }

  const allLinks = extractMarkdownLinkTargets(doc);

  if (publishable) {
    // 1. H1 title (must be visible outside comments/fences)
    const h1Entry = doc.lines.find(
      (entry) =>
        !entry.inFence && !entry.inIndentedCode && entry.blockquoteDepth === 0 &&
        /^ {0,3}#\s+/.test(entry.structure),
    );
    if (!h1Entry) {
      violations.push({
        rule: 'h1-title',
        message: "missing H1 title starting with '# @netscript/'",
      });
    } else if (expectedName) {
      const h1Re = new RegExp(`^#\\s+${escapeRegExp(expectedName)}(?:$|\\s)`);
      if (!h1Re.test(h1Entry.structure.trim())) {
        violations.push({
          rule: 'h1-title',
          line: h1Entry.lineNumber,
          message: `H1 title must start with '# ${expectedName}'`,
        });
      }
    } else if (!/^#\s+@netscript\/(?!<)/.test(h1Entry.structure.trim())) {
      violations.push({
        rule: 'h1-title',
        line: h1Entry.lineNumber,
        message: "missing H1 title starting with '# @netscript/'",
      });
    }

    // 2. Lead tagline strictly between H1 and first H2 (M1) + JSR byte cap + 60-word opener cap.
    const leadTagline = extractLeadTaglineBetweenH1AndH2(doc);
    if (!leadTagline || PLACEHOLDER_TOKEN_RE.test(leadTagline)) {
      violations.push({
        rule: 'tagline-missing',
        message: 'missing opening tagline paragraph between H1 and first H2',
      });
    } else {
      const leadBytes = new TextEncoder().encode(leadTagline).byteLength;
      const jsrBytes = taglineBytes(text);
      const effectiveBytes = Math.max(leadBytes, jsrBytes);
      if (effectiveBytes > DESCRIPTION_MAX_BYTES) {
        violations.push({
          rule: 'tagline-bytes',
          message: `JSR tagline is ${effectiveBytes} bytes; maximum is ${DESCRIPTION_MAX_BYTES}`,
        });
      }
      const openerWords = leadTagline.split(/\s+/).filter(Boolean).length;
      if (openerWords > OPENER_MAX_WORDS) {
        violations.push({
          rule: 'opener-length',
          message: `opener paragraph is ${openerWords} words; maximum is ${OPENER_MAX_WORDS}`,
        });
      }
    }

    const sections = extractSections(doc);

    // 3. ## Install (uses visible lines + raw lines inside fenced code blocks, never comments)
    const install = getSection(sections, 'Install', 'Installation');
    if (install === null) {
      violations.push({ rule: 'install-section', message: "missing '## Install' section" });
    } else {
      const installText = install.lines
        .map((l) => (l.inFence ? l.content : l.structure))
        .join('\n');
      if (expectedName) {
        const expectedInstallRe = new RegExp(
          `deno\\s+add\\b[^\\n]*\\bjsr:${
            escapeRegExp(expectedName)
          }(?:@<[^>]+>)?(?=[\\s\`"'\\\\]|$)`,
        );
        if (!expectedInstallRe.test(installText)) {
          violations.push({
            rule: 'install-command',
            message: `'## Install' section missing 'deno add ... jsr:${expectedName}'`,
          });
        }
      } else if (!/deno\s+add\b[^\n]*\bjsr:@netscript\/(?!<)/.test(installText)) {
        violations.push({
          rule: 'install-command',
          message: "'## Install' section missing 'deno add jsr:@netscript/'",
        });
      }
      if (HARDCODED_NETSCRIPT_VERSION_RE.test(installText)) {
        violations.push({
          rule: 'install-hardcoded-version',
          message:
            "'## Install' section pins a hardcoded numeric @netscript/* version; omit version or use @<version>",
        });
      }
    }

    // 4. ## Quick example / ## Quick start (must have at least one closed, non-empty fenced block)
    const quick = getSection(sections, 'Quick example', 'Quick start');
    if (quick === null) {
      violations.push({
        rule: 'quick-section',
        message: "missing '## Quick example' (or '## Quick start') section",
      });
    } else {
      const hasNonEmptyClosedFence = quick.lines.some(
        (l) =>
          l.inFence &&
          l.fenceId > 0 &&
          doc.closedFenceIds.has(l.fenceId) &&
          (doc.fenceBodyLines.get(l.fenceId) ?? 0) > 0,
      );
      if (!hasNonEmptyClosedFence) {
        violations.push({
          rule: 'quick-code-block',
          message: "'## Quick example' section missing a closed, non-empty fenced code block",
        });
      }
    }

    // 5. ## Permissions / ## Required permissions (F-9, rejecting empty/comment/subheading/TODO/placeholder)
    const permissions = getSection(sections, 'Permissions', 'Required permissions');
    if (permissions === null) {
      violations.push({
        rule: 'permissions-section',
        message: "missing '## Permissions' (or '## Required permissions') section (F-9)",
      });
    } else {
      const meaningfulLines = permissions.lines
        .filter((l) => !l.inFence && !l.inIndentedCode)
        .map((l) => l.structure.trim())
        .filter((line) => line.length > 0 && !/^#{3,6}\s+/.test(line));
      const bodyText = meaningfulLines.join(' ').trim();
      const isStubOrPlaceholder = bodyText.length === 0 ||
        /^(?:todo|tbd|none yet|placeholder)[\s.!]*$/i.test(bodyText) ||
        PLACEHOLDER_TOKEN_RE.test(bodyText);
      if (isStubOrPlaceholder) {
        violations.push({
          rule: 'permissions-empty',
          message:
            "'## Permissions' section must declare required Deno permissions or explicitly state none",
        });
      }
    }

    // 6. ## Docs / ## Documentation (must contain at least one visible Markdown link outside comments/fences)
    const docs = getSection(sections, 'Docs', 'Documentation');
    if (docs === null) {
      violations.push({
        rule: 'docs-section',
        message: "missing '## Docs' (or '## Documentation') section",
      });
    } else {
      const docsLineNumbers = new Set(docs.lines.map((l) => l.lineNumber));
      const hasVisibleLink = allLinks.some((link) => docsLineNumbers.has(link.lineNumber));
      if (!hasVisibleLink) {
        violations.push({
          rule: 'docs-link',
          message: "'## Docs' section missing at least one visible Markdown link",
        });
      }
    }

    // Raw docs/site/ check across links and non-code prose (deduped for reference defs).
    for (const link of allLinks) {
      if (RAW_DOCS_SITE_RE.test(link.rawTarget)) {
        violations.push({
          rule: 'raw-docs-site-link',
          line: link.lineNumber,
          message:
            `line ${link.lineNumber}: raw internal 'docs/site/' link '${link.rawTarget}' is broken on JSR`,
        });
      }
    }
    for (const entry of doc.lines) {
      if (entry.inFence || entry.inIndentedCode) continue;
      const proseOnly = stripLinkDestinationsAndHtmlTags(entry.prose);
      if (RAW_DOCS_SITE_RE.test(proseOnly)) {
        violations.push({
          rule: 'raw-docs-site-link',
          line: entry.lineNumber,
          message:
            `line ${entry.lineNumber}: raw internal 'docs/site/' path in publishable README prose`,
        });
      }
    }
  }

  // 8. Universal: zero bare `#N` or `owner/repo#N` issue/PR leaks in visible prose.
  for (const entry of doc.lines) {
    if (entry.inFence || entry.inIndentedCode) continue;
    const prose = stripLinkDestinationsAndHtmlTags(entry.prose);
    for (const match of prose.matchAll(ISSUE_REF_LEAK_RE)) {
      violations.push({
        rule: 'issue-ref-leak',
        line: entry.lineNumber,
        message: `line ${entry.lineNumber}: internal issue/PR reference '${
          match[0]
        }' leaked in public README prose`,
      });
    }
  }

  // 9. Universal: GFM table integrity.
  violations.push(...validateTables(doc));

  return violations;
}

/**
 * Verify all relative file links outside comments/fences/code spans resolve on disk and stay inside
 * `rootDir` (when provided).
 */
export async function validateReadmeRelativeLinks(
  text: string,
  filePath: string,
  rootDir?: string,
): Promise<ReadmeViolation[]> {
  const violations: ReadmeViolation[] = [];
  const doc = scanMarkdown(text);
  const absFile = resolve(filePath);
  const baseDir = dirname(absFile);
  const resolvedRoot = rootDir ? resolve(rootDir) : null;

  for (const link of extractMarkdownLinkTargets(doc)) {
    const raw = link.rawTarget;
    // Skip URI schemes (https:, mailto:, jsr:, etc.), fragment-only anchors (#...), and site-root paths (/...).
    if (/^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|#|\/)/.test(raw)) continue;
    const cleanPath = raw.split(/[?#]/)[0];
    if (!cleanPath) continue;
    let decodedPath = cleanPath;
    try {
      decodedPath = decodeURIComponent(cleanPath);
    } catch {
      // Keep raw path when percent-encoding is malformed; validate literally below.
    }
    if (decodedPath.includes('\0')) {
      violations.push({
        rule: 'broken-relative-link',
        line: link.lineNumber,
        message: `line ${link.lineNumber}: relative link target '${raw}' contains invalid NUL byte`,
      });
      continue;
    }

    const resolvedTarget = resolve(baseDir, decodedPath);
    if (resolvedRoot !== null) {
      const fromRoot = relative(resolvedRoot, resolvedTarget);
      if (fromRoot === '..' || fromRoot.startsWith('../') || fromRoot.startsWith('..\\')) {
        violations.push({
          rule: 'broken-relative-link',
          line: link.lineNumber,
          message: `line ${link.lineNumber}: relative link target '${raw}' escapes repository root`,
        });
        continue;
      }
    }

    try {
      await Deno.stat(resolvedTarget);
    } catch (error) {
      const reason = error instanceof Deno.errors.NotFound
        ? 'does not exist'
        : error instanceof Error
        ? error.message
        : String(error);
      violations.push({
        rule: 'broken-relative-link',
        line: link.lineNumber,
        message: `line ${link.lineNumber}: relative link target '${raw}' (${reason})`,
      });
    }
  }
  return violations;
}

/** Advisory non-blocking warnings (e.g., word-count budget > 2,500 words). */
export function collectReadmeWarnings(text: string): ReadmeWarning[] {
  const warnings: ReadmeWarning[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words > README_WARN_WORDS) {
    warnings.push({
      rule: 'readme-length',
      message: `README has ${words} words (advisory ceiling ${README_WARN_WORDS})`,
    });
  }
  return warnings;
}

interface SiblingManifestMeta {
  readonly publishable: boolean;
  readonly expectedName?: string;
  readonly manifestViolations: readonly ReadmeViolation[];
}

async function readSiblingManifest(
  dir: string,
): Promise<
  { path: string; data: Record<string, unknown> } | { path: string; error: string } | null
> {
  for (const filename of ['deno.json', 'deno.jsonc']) {
    const manifestPath = resolve(dir, filename);
    let raw: string;
    try {
      raw = await Deno.readTextFile(manifestPath);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      return {
        path: filename,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    try {
      const parsed: unknown = parseJsonc(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { path: filename, error: 'manifest root must be a JSON object' };
      }
      return { path: filename, data: parsed as Record<string, unknown> };
    } catch (error) {
      return {
        path: filename,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return null;
}

async function resolveSiblingMetadata(
  filePath: string,
  relPath: string,
): Promise<SiblingManifestMeta> {
  const dir = dirname(resolve(filePath));
  const normalized = relPath.replaceAll('\\', '/');
  const inPackageOrPlugin = /^(?:packages|plugins)\/[^/]+\/README\.md$/.test(normalized);
  const inInternalRoot = /^(?:apps|tools|resources)\//.test(normalized);

  const loaded = await readSiblingManifest(dir);
  if (loaded !== null && 'error' in loaded) {
    return {
      publishable: !inInternalRoot,
      manifestViolations: [{
        rule: 'manifest-invalid',
        message: `sibling ${loaded.path} is invalid JSONC: ${loaded.error}`,
      }],
    };
  }

  if (loaded !== null) {
    const manifest = loaded.data;
    if (manifest.publish === false) {
      return { publishable: false, manifestViolations: [] };
    }
    if (inInternalRoot) {
      return { publishable: false, manifestViolations: [] };
    }
    const rawName = manifest.name;
    const validName = typeof rawName === 'string' && rawName.startsWith('@netscript/')
      ? rawName
      : undefined;
    if (inPackageOrPlugin) {
      if (!validName) {
        return {
          publishable: true,
          manifestViolations: [{
            rule: 'manifest-name-invalid',
            message:
              `sibling ${loaded.path} must declare a string "name" starting with "@netscript/" (got ${
                JSON.stringify(rawName)
              })`,
          }],
        };
      }
      return { publishable: true, expectedName: validName, manifestViolations: [] };
    }
    if (validName !== undefined) {
      return { publishable: true, expectedName: validName, manifestViolations: [] };
    }
    return { publishable: false, manifestViolations: [] };
  }

  if (inInternalRoot) return { publishable: false, manifestViolations: [] };
  return { publishable: true, manifestViolations: [] };
}

/** Full disk-backed audit of one README file (manifest, structure, hygiene, relative links, warnings). */
export async function auditReadmeFile(
  filePath: string,
  rootDir: string = Deno.cwd(),
): Promise<UnitResult> {
  const absPath = resolve(rootDir, filePath);
  const relPath = relative(rootDir, absPath).replaceAll('\\', '/');
  const meta = await resolveSiblingMetadata(absPath, relPath);

  let text: string;
  try {
    text = await Deno.readTextFile(absPath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return {
        path: relPath,
        scope: meta.publishable ? 'publishable' : 'internal',
        ok: false,
        violations: [
          ...meta.manifestViolations,
          { rule: 'missing-file', message: 'README.md not found' },
        ],
        warnings: [],
      };
    }
    throw error;
  }

  const violations = [
    ...meta.manifestViolations,
    ...validateReadmeStandard(text, {
      publishable: meta.publishable,
      expectedName: meta.expectedName,
    }),
    ...(await validateReadmeRelativeLinks(text, absPath, rootDir)),
  ];
  const warnings = collectReadmeWarnings(text);

  return {
    path: relPath,
    scope: meta.publishable ? 'publishable' : 'internal',
    ok: violations.length === 0,
    violations,
    warnings,
  };
}

/**
 * Discover default audit targets under `rootDir`:
 *  - Every publishable `packages/*` / `plugins/*` manifest (so missing README.md fails closed), AND
 *  - Every existing workspace README under the default globs.
 */
export async function discoverDefaultTargets(rootDir: string = Deno.cwd()): Promise<string[]> {
  const found = new Set<string>();

  // 1. Discover packages/* and plugins/* by manifest so a new publishable package without README.md fails.
  for (const glob of PUBLISHABLE_MANIFEST_GLOBS) {
    for await (
      const entry of expandGlob(glob, {
        root: rootDir,
        includeDirs: false,
        exclude: [...DEFAULT_EXCLUDES],
      })
    ) {
      const dir = dirname(entry.path);
      const loaded = await readSiblingManifest(dir);
      if (loaded !== null && !('error' in loaded) && loaded.data.publish === false) {
        continue;
      }
      const readmeRel = relative(rootDir, resolve(dir, 'README.md')).replaceAll('\\', '/');
      found.add(readmeRel);
    }
  }

  // 2. Discover all existing workspace READMEs (publishable and internal).
  for (const glob of DEFAULT_README_GLOBS) {
    for await (
      const entry of expandGlob(glob, {
        root: rootDir,
        includeDirs: false,
        exclude: [...DEFAULT_EXCLUDES],
      })
    ) {
      found.add(relative(rootDir, entry.path).replaceAll('\\', '/'));
    }
  }

  return [...found].sort();
}

async function resolvePaths(args: Args, rootDir: string = Deno.cwd()): Promise<string[]> {
  if (args.paths.length > 0) return args.paths;
  return await discoverDefaultTargets(rootDir);
}

async function main(): Promise<void> {
  const args = parseArgs(Deno.args);
  if (args.help) {
    console.log(HELP);
    Deno.exit(0);
  }

  const paths = await resolvePaths(args);
  const results: UnitResult[] = [];

  for (const path of paths) {
    results.push(await auditReadmeFile(path));
  }

  const failed = results.filter((r) => !r.ok);
  const publishableCount = results.filter((r) => r.scope === 'publishable').length;
  const internalCount = results.length - publishableCount;
  const warningCount = results.reduce((sum, r) => sum + r.warnings.length, 0);
  const emptyDefaultScan = args.paths.length === 0 && results.length === 0;
  const ok = !emptyDefaultScan && failed.length === 0;
  const report = {
    gate: 'F-25',
    ok,
    scanned: results.length,
    publishable: publishableCount,
    internal: internalCount,
    nonConformant: failed.length,
    warnings: warningCount,
    ...(emptyDefaultScan ? { error: 'no README.md files or publishable manifests matched' } : {}),
    results,
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (args.pretty) {
    if (emptyDefaultScan) {
      console.error(
        'F-25 README standard FAIL - no README.md files or publishable manifests matched.',
      );
    } else if (ok) {
      console.log(
        `F-25 README standard OK - ${results.length} README(s) conform ` +
          `(${publishableCount} publishable, ${internalCount} internal, ${warningCount} length warning(s)).`,
      );
    } else {
      console.error(
        `F-25 README standard FAIL - ${failed.length}/${results.length} non-conformant:`,
      );
      for (const r of failed) {
        console.error(`  ${r.path} (${r.scope})`);
        for (const v of r.violations) console.error(`    - [${v.rule}] ${v.message}`);
      }
    }
  } else {
    console.log(JSON.stringify(report));
  }

  Deno.exit(ok ? 0 : 1);
}

if (import.meta.main) await main();
