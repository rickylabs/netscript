/** TypeScript-like fence tags compiled by the documentation snippet gate. */
export const CHECKED_LANGUAGES = ['ts', 'tsx', 'typescript'] as const;

/** A recognized documentation fence language. */
export type CheckedLanguage = (typeof CHECKED_LANGUAGES)[number];

/** Stable source provenance and content for one fenced documentation block. */
export interface FencedBlock {
  sourcePath: string;
  fenceOrdinal: number;
  openingLine: number;
  codeStartLine: number;
  closingLine: number;
  delimiter: '`' | '~';
  delimiterLength: number;
  infoString: string;
  language: string;
  checkedLanguage?: CheckedLanguage;
  compilationExtension?: 'ts' | 'tsx';
  exemptionReason?: string;
  body: string;
}

type PrefixToken =
  | { readonly kind: 'quote' }
  | { readonly kind: 'indent'; readonly width: number };

const REASONED_MARKER = /^(ts|tsx|typescript)[ \t]+no-check:[ \t]*(\S(?:.*\S)?)[ \t]*$/;

function isCheckedLanguage(value: string): value is CheckedLanguage {
  return (CHECKED_LANGUAGES as readonly string[]).includes(value);
}

/** Validate and classify a code fence info string (`lang` + optional `no-check:<reason>`). */
export function classifyFenceInfoString(
  infoString: string,
  sourcePath: string,
  openingLine: number,
): Pick<FencedBlock, 'language' | 'checkedLanguage' | 'compilationExtension' | 'exemptionReason'> {
  const language = infoString.split(/[ \t]/, 1)[0] ?? '';
  if (!isCheckedLanguage(language)) return { language };

  const compilationExtension = language === 'tsx' ? 'tsx' : 'ts';
  if (infoString === language) return { language, checkedLanguage: language, compilationExtension };

  const marker = REASONED_MARKER.exec(infoString);
  if (marker) {
    return {
      language,
      checkedLanguage: language,
      compilationExtension,
      exemptionReason: marker[2].trim(),
    };
  }

  const reasonHint = infoString.includes('no-check')
    ? 'expected no-check:<nonblank reason>'
    : 'extra fence attributes are not allowed';
  throw new Error(`${sourcePath}:${openingLine}: malformed ${language} fence: ${reasonHint}`);
}

function visualWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += ch === '\t' ? 4 - (width % 4) : 1;
  }
  return width;
}

function consumeSpaces(line: string, maxColumns: number): string {
  let i = 0;
  let cols = 0;
  while (i < line.length && cols < maxColumns) {
    const ch = line[i];
    if (ch === ' ') {
      i++;
      cols++;
    } else if (ch === '\t') {
      const step = 4 - (cols % 4);
      if (cols + step > maxColumns) break;
      i++;
      cols += step;
    } else {
      break;
    }
  }
  return line.slice(i);
}

/**
 * Parse an opening line's container prefixes (arbitrary nesting of blockquotes `>` and list markers
 * or list-continuation indentation) before a fenced code block delimiter.
 */
function parseOpeningFenceLine(
  line: string,
  inList: boolean,
): {
  readonly tokens: readonly PrefixToken[];
  readonly fenceIndent: number;
  readonly delimiter: '`' | '~';
  readonly delimiterLength: number;
  readonly infoString: string;
} | null {
  const tokens: PrefixToken[] = [];
  let rest = line;
  let sawContainer = false;

  while (true) {
    // Match optional leading spaces + blockquote marker `>` (+ optional single space).
    const quoteMatch = /^([ \t]*)>[ \t]?/.exec(rest);
    if (quoteMatch) {
      const leadWidth = visualWidth(quoteMatch[1]!);
      if (leadWidth >= 4 && !sawContainer && !inList) return null;
      if (leadWidth > 0) tokens.push({ kind: 'indent', width: leadWidth });
      tokens.push({ kind: 'quote' });
      rest = rest.slice(quoteMatch[0].length);
      sawContainer = true;
      continue;
    }

    // Match optional leading spaces + unordered/ordered list marker (`- `, `* `, `+ `, `1. `, `1) `).
    const listMatch = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)/.exec(rest);
    if (listMatch) {
      const leadSpaces = /^[ \t]*/.exec(listMatch[1]!)![0]!;
      if (visualWidth(leadSpaces) >= 4 && !sawContainer && !inList) return null;
      tokens.push({ kind: 'indent', width: visualWidth(listMatch[1]!) });
      rest = rest.slice(listMatch[0].length);
      sawContainer = true;
      continue;
    }

    // Match indentation preceding a nested blockquote or fence inside a list.
    const indentMatch = /^([ \t]+)/.exec(rest);
    if (indentMatch) {
      const width = visualWidth(indentMatch[1]!);
      const afterIndent = rest.slice(indentMatch[0].length);
      if (afterIndent.startsWith('>')) {
        if (width >= 4 && !sawContainer && !inList) return null;
        tokens.push({ kind: 'indent', width });
        rest = afterIndent;
        continue;
      }
      const fenceAfter = /^(`{3,}|~{3,})(.*)$/.exec(afterIndent);
      if (fenceAfter) {
        if (width >= 4 && !sawContainer && !inList) return null;
        const delimiter = fenceAfter[1]![0] as '`' | '~';
        const infoString = fenceAfter[2]!.trim();
        if (delimiter === '`' && infoString.includes('`')) return null;
        if (sawContainer || inList) {
          tokens.push({ kind: 'indent', width });
          return {
            tokens,
            fenceIndent: 0,
            delimiter,
            delimiterLength: fenceAfter[1]!.length,
            infoString,
          };
        }
        return {
          tokens,
          fenceIndent: width,
          delimiter,
          delimiterLength: fenceAfter[1]!.length,
          infoString,
        };
      }
      return null;
    }

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(rest);
    if (!fenceMatch) return null;
    const delimiter = fenceMatch[1]![0] as '`' | '~';
    const infoString = fenceMatch[2]!.trim();
    if (delimiter === '`' && infoString.includes('`')) return null;
    return {
      tokens,
      fenceIndent: 0,
      delimiter,
      delimiterLength: fenceMatch[1]!.length,
      infoString,
    };
  }
}

/** Strip a parsed container prefix sequence (quotes and list indents) plus opening fence indent. */
function stripContainerPrefix(
  line: string,
  tokens: readonly PrefixToken[],
  fenceIndent: number,
): string {
  let rest = line;
  for (const token of tokens) {
    if (token.kind === 'indent') {
      rest = consumeSpaces(rest, token.width);
    } else {
      const m = /^[ \t]{0,3}>[ \t]?/.exec(rest);
      if (!m) break;
      rest = rest.slice(m[0].length);
    }
  }
  if (fenceIndent > 0) {
    rest = consumeSpaces(rest, fenceIndent);
  }
  return rest;
}

function lineStartsList(line: string): boolean {
  const withoutQuotes = line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, '');
  return /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(withoutQuotes);
}

/**
 * Extract Markdown/Vento fenced code blocks with stable source provenance and strict TS marker
 * validation. Stands alone without external or `apps/docs` imports so it can ship in the CLI.
 */
export function extractFencedBlocks(source: string, sourcePath: string): FencedBlock[] {
  const lines = source.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  const blocks: FencedBlock[] = [];
  let inList = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const opening = parseOpeningFenceLine(line, inList);
    if (!opening) {
      if (lineStartsList(line)) {
        inList = true;
      } else if (line.trim().length > 0) {
        const withoutQuotes = line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, '');
        if (!/^[ \t]/.test(withoutQuotes)) {
          inList = false;
        }
      }
      continue;
    }

    const { tokens, fenceIndent, delimiter, delimiterLength, infoString } = opening;
    const openingLine = index + 1;
    const classification = classifyFenceInfoString(infoString, sourcePath, openingLine);
    const bodyStart = index + 1;
    let closingIndex = -1;

    for (let candidate = bodyStart; candidate < lines.length; candidate++) {
      const stripped = stripContainerPrefix(lines[candidate]!, tokens, 0);
      const closing = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(stripped);
      if (!closing || closing[1]![0] !== delimiter || closing[1]!.length < delimiterLength) {
        continue;
      }

      const trailing = closing[2]!.trim();
      if (trailing.length === 0) {
        closingIndex = candidate;
        break;
      }
      if (trailing.includes('no-check')) {
        throw new Error(
          `${sourcePath}:${candidate + 1}: no-check marker belongs on the opening fence`,
        );
      }
    }

    if (closingIndex < 0) {
      throw new Error(
        `${sourcePath}:${openingLine}: unclosed ${delimiter.repeat(delimiterLength)} fence`,
      );
    }

    const bodyLines = lines
      .slice(bodyStart, closingIndex)
      .map((bodyLine) => stripContainerPrefix(bodyLine, tokens, fenceIndent));

    blocks.push({
      sourcePath,
      fenceOrdinal: blocks.length + 1,
      openingLine,
      codeStartLine: openingLine + 1,
      closingLine: closingIndex + 1,
      delimiter,
      delimiterLength,
      infoString,
      ...classification,
      body: bodyLines.join('\n'),
    });
    index = closingIndex;
  }

  return blocks;
}
