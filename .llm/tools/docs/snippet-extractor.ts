import { lineOf, parseBody, visit } from '../../../apps/docs/content/page.ts';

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

const OPENING_FENCE = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*[ \t]*(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*[ \t]*(`{3,}|~{3,})[ \t]*$/;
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

/**
 * Extract fenced Markdown/Vento code blocks using the shared `apps/docs/content/page.ts` AST
 * parser (supporting arbitrary nesting in lists and blockquotes), with strict TS marker validation
 * and unclosed-fence checks.
 */
export function extractFencedBlocks(source: string, sourcePath: string): FencedBlock[] {
  const normalized = source.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const lines = normalized.split('\n');
  const root = parseBody(normalized);
  const blocks: FencedBlock[] = [];

  visit(root.children, (node) => {
    if (node.type !== 'code') return;

    const openingLine = lineOf(node);
    const closingLine = node.position?.end.line ?? openingLine;
    const rawOpening = lines[openingLine - 1] ?? '';
    const opening = OPENING_FENCE.exec(rawOpening);
    // Skip indented code blocks (no opening fence characters).
    if (!opening) return;

    const delimiter = opening[1]![0] as '`' | '~';
    const delimiterLength = opening[1]!.length;
    const infoString = opening[2]!.trim();

    // Detect `no-check` mistakenly placed on a closing fence (which CommonMark leaves inside body).
    const bodyLines = node.value.split('\n');
    for (let i = 0; i < bodyLines.length; i++) {
      const candidate = bodyLines[i]!;
      const trailingFence = /^[ \t]*(`{3,}|~{3,})[ \t]+(.+)$/.exec(candidate);
      if (
        trailingFence &&
        trailingFence[1]![0] === delimiter &&
        trailingFence[1]!.length >= delimiterLength &&
        trailingFence[2]!.includes('no-check')
      ) {
        throw new Error(
          `${sourcePath}:${openingLine + 1 + i}: no-check marker belongs on the opening fence`,
        );
      }
    }

    const rawClosing = lines[closingLine - 1] ?? '';
    const closing = CLOSING_FENCE.exec(rawClosing);
    const isClosed = closingLine > openingLine &&
      closing !== null &&
      closing[1]![0] === delimiter &&
      closing[1]!.length >= delimiterLength;
    if (!isClosed) {
      throw new Error(
        `${sourcePath}:${openingLine}: unclosed ${delimiter.repeat(delimiterLength)} fence`,
      );
    }

    const classification = classifyFenceInfoString(infoString, sourcePath, openingLine);
    blocks.push({
      sourcePath,
      fenceOrdinal: blocks.length + 1,
      openingLine,
      codeStartLine: openingLine + 1,
      closingLine,
      delimiter,
      delimiterLength,
      infoString,
      ...classification,
      body: node.value,
    });
  });

  return blocks;
}
