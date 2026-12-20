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

// Match top-level fences as well as fences nested inside blockquotes (`> `) or list items.
const OPENING_FENCE =
  /^((?:[ \t]*>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})(.*)$/;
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

/** Strip a blockquote/list indentation prefix from a nested fence line. */
function stripContainerPrefix(line: string, quoteDepth: number, indentWidth: number): string {
  let rest = line;
  for (let i = 0; i < quoteDepth; i++) {
    const m = /^[ \t]*>[ \t]?/.exec(rest);
    if (!m) break;
    rest = rest.slice(m[0].length);
  }
  if (indentWidth > 0) {
    let removed = 0;
    while (removed < indentWidth && rest.length > 0 && (rest[0] === ' ' || rest[0] === '\t')) {
      rest = rest.slice(1);
      removed++;
    }
  }
  return rest;
}

/** Extract Markdown/Vento fences with stable source provenance and strict TS marker validation. */
export function extractFencedBlocks(source: string, sourcePath: string): FencedBlock[] {
  const lines = source.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  const blocks: FencedBlock[] = [];
  let inList = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const opening = OPENING_FENCE.exec(line);
    if (!opening) {
      if (/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(line)) {
        inList = true;
      } else if (line.trim().length > 0 && !/^[ \t]/.test(line)) {
        inList = false;
      }
      continue;
    }

    const rawPrefix = opening[1];
    const fence = opening[2];
    const infoString = opening[3].trim();
    // Backtick fences cannot contain backticks in the info string (CommonMark §4.5).
    if (fence[0] === '`' && infoString.includes('`')) continue;
    // Top-level 4+ spaces outside a quote or list container is an indented code block, not a fence.
    const quoteDepth = (rawPrefix.match(/>/g) ?? []).length;
    const hasListMarker = /(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(rawPrefix);
    if (quoteDepth === 0 && !hasListMarker && !inList && rawPrefix.length > 3) continue;

    const delimiter = fence[0] as '`' | '~';
    const delimiterLength = fence.length;
    const afterQuotes = rawPrefix.replace(/^(?:[ \t]*>[ \t]?)+/, '');
    const indentWidth = afterQuotes.length;
    const openingLine = index + 1;
    const classification = classifyFenceInfoString(infoString, sourcePath, openingLine);
    const bodyStart = index + 1;
    let closingIndex = -1;

    for (let candidate = bodyStart; candidate < lines.length; candidate++) {
      const stripped = stripContainerPrefix(lines[candidate], quoteDepth, indentWidth);
      const closing = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(stripped);
      if (!closing || closing[1][0] !== delimiter || closing[1].length < delimiterLength) continue;

      const trailing = closing[2].trim();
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
      .map((line) => stripContainerPrefix(line, quoteDepth, indentWidth));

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
