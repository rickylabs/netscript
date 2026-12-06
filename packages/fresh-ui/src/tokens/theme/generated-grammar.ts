import { parseGeneratedSelector } from './css-syntax.ts';
import type {
  GeneratedCssRule,
  GeneratedCssViolation,
  GeneratedSupportsLayer,
} from './theme-contract.ts';

/** Exact `@supports` headers emitted by NetScript's token compiler and brand generator. */
const GENERATED_SUPPORTS_HEADERS: Readonly<Record<string, GeneratedSupportsLayer>> = {
  '@supports (color: oklch(50% 0.1 120))': 'oklch',
  '@supports (color: oklch(50% 0.1 120)) and (color: color-mix(in oklab, red, blue))':
    'oklch-and-mix',
  '@supports (animation-timing-function: linear(0, 1))': 'linear-easing',
};

/** Compute 1-based line number for a character offset in LF-normalized text. */
export function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) if (text[i] === '\n') line++;
  return line;
}

const makeViolation = (line: number, reason: string, token?: string): GeneratedCssViolation => ({
  line,
  reason,
  ...(token ? { token } : {}),
});

/** Skip whitespace and closed CSS comments starting at `index`. */
export function skipWsAndComments(
  text: string,
  index: number,
  baseLine: number,
): { readonly index: number; readonly error?: GeneratedCssViolation } {
  let i = index;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) {
        const line = baseLine + lineAtOffset(text, i) - 1;
        return {
          index: text.length,
          error: makeViolation(line, `cannot verify: unclosed comment at line ${line}`),
        };
      }
      i = close + 2;
      continue;
    }
    break;
  }
  return { index: i };
}

/** Validate preamble before the first generated block: only whitespace, comments, or `@charset`. */
export function scanAllowedPreamble(
  text: string,
  baseLine: number,
): { readonly endIndex: number; readonly violation?: GeneratedCssViolation } {
  let i = 0;
  while (i < text.length) {
    const skipped = skipWsAndComments(text, i, baseLine);
    if (skipped.error) return { endIndex: i, violation: skipped.error };
    i = skipped.index;
    if (i >= text.length) return { endIndex: i };
    const charset = text.slice(i).match(/^@charset\s+(?:"[^"\r\n]*"|'[^'\r\n]*')\s*;/i);
    if (charset) {
      i += charset[0].length;
      continue;
    }
    return { endIndex: i };
  }
  return { endIndex: i };
}

function validateGeneratedValue(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return 'empty declaration value';
  if (trimmed.includes('\\')) return 'backslash escape in generated declaration value';
  if (/\blight-dark\s*\(/i.test(trimmed)) return 'light-dark() inside generated block';
  let paren = 0;
  let bracket = 0;
  let inString: string | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (ch === '\n') return 'unclosed string in generated declaration value';
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === '!') return 'bang/!important token inside generated block';
    if (ch === '{' || ch === '}') return 'brace inside generated declaration value';
    if (ch === '(') paren++;
    else if (ch === ')' && --paren < 0) return 'unbalanced ")" in generated declaration value';
    else if (ch === '[') bracket++;
    else if (ch === ']' && --bracket < 0) return 'unbalanced "]" in generated declaration value';
  }
  if (inString) return 'unclosed string in generated declaration value';
  if (paren !== 0) return 'unbalanced parentheses in generated declaration value';
  if (bracket !== 0) return 'unbalanced brackets in generated declaration value';
  for (const match of trimmed.matchAll(/\bvar\s*\(([^)]*)\)/gi)) {
    if (!/^\s*--ns-[a-z0-9-]+\s*$/.test(match[1])) {
      return `non-generated var(${match[1].trim()}) inside generated block`;
    }
  }
  return undefined;
}

function parseGeneratedRuleBody(
  body: string,
  bodyBaseLine: number,
): { readonly nsDeclarations: Record<string, string>; readonly error?: GeneratedCssViolation } {
  const nsDeclarations: Record<string, string> = {};
  const fail = (line: number, msg: string, token?: string) => ({
    nsDeclarations,
    error: makeViolation(line, msg, token),
  });
  let i = 0;
  while (i < body.length) {
    const skipped = skipWsAndComments(body, i, bodyBaseLine);
    if (skipped.error) return { nsDeclarations, error: skipped.error };
    i = skipped.index;
    if (i >= body.length) break;

    const declStart = i;
    const declLine = bodyBaseLine + lineAtOffset(body, declStart) - 1;
    let inString: string | null = null;
    let semi = -1;
    while (i < body.length) {
      const ch = body[i];
      if (inString) {
        if (ch === '\\') {
          return fail(
            declLine,
            `cannot verify: backslash escape in generated block at line ${declLine}`,
          );
        }
        if (ch === '\n') {
          return fail(
            declLine,
            `cannot verify: unclosed string in generated block at line ${declLine}`,
          );
        }
        if (ch === inString) inString = null;
        i++;
        continue;
      }
      if (ch === '/' && body[i + 1] === '*') {
        const close = body.indexOf('*/', i + 2);
        if (close === -1) {
          return fail(
            declLine,
            `cannot verify: unclosed comment in generated block at line ${declLine}`,
          );
        }
        i = close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        i++;
        continue;
      }
      if (ch === '{' || ch === '}') {
        return fail(
          declLine,
          `cannot verify: nested rule or brace inside generated block at line ${declLine}`,
        );
      }
      if (ch === ';') {
        semi = i++;
        break;
      }
      i++;
    }
    if (inString) {
      return fail(
        declLine,
        `cannot verify: unclosed string in generated block at line ${declLine}`,
      );
    }
    const rawDecl = (semi === -1 ? body.slice(declStart) : body.slice(declStart, semi)).trim();
    if (!rawDecl || rawDecl.includes('/*')) {
      return fail(
        declLine,
        `cannot verify: unexpected syntax in generated block at line ${declLine}`,
      );
    }
    const colon = rawDecl.indexOf(':');
    if (colon === -1) {
      return fail(declLine, `cannot verify: malformed declaration at line ${declLine}`);
    }
    const property = rawDecl.slice(0, colon).trim();
    const value = rawDecl.slice(colon + 1).trim();
    if (property === 'color-scheme') {
      if (value !== 'light' && value !== 'dark') {
        return fail(
          declLine,
          `cannot verify: unsupported color-scheme "${value}" at line ${declLine}`,
        );
      }
      continue;
    }
    if (!/^--ns-[a-z0-9-]+$/.test(property)) {
      return fail(
        declLine,
        `cannot verify: non-generated property "${property}" at line ${declLine}`,
        property,
      );
    }
    const valueError = validateGeneratedValue(value);
    if (valueError) {
      return fail(
        declLine,
        `cannot verify ${property} at line ${declLine} (${valueError})`,
        property,
      );
    }
    nsDeclarations[property.slice('--ns-'.length)] = value;
  }
  return { nsDeclarations };
}

function readBalancedBlock(text: string, start: number, baseLine: number): {
  readonly headerRaw: string;
  readonly body: string;
  readonly bodyBaseLine: number;
  readonly endIndex: number;
  readonly error?: GeneratedCssViolation;
} {
  let i = start;
  const startLine = baseLine + lineAtOffset(text, start) - 1;
  const fail = (msg: string) => ({
    headerRaw: '',
    body: '',
    bodyBaseLine: startLine,
    endIndex: text.length,
    error: makeViolation(startLine, msg),
  });
  let inString: string | null = null;
  let braceStart = -1;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') {
        return fail(`cannot verify: backslash escape in generated header at line ${startLine}`);
      }
      if (ch === '\n') {
        return fail(`cannot verify: unclosed string in generated header at line ${startLine}`);
      }
      if (ch === inString) inString = null;
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      return fail(`cannot verify: comment inside header at line ${startLine}`);
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      i++;
      continue;
    }
    if (ch === ';' || ch === '}') {
      return fail(`cannot verify: unexpected "${ch}" in generated block at line ${startLine}`);
    }
    if (ch === '{') {
      braceStart = i;
      break;
    }
    i++;
  }
  if (braceStart === -1) {
    return fail(`cannot verify: unterminated rule header at line ${startLine}`);
  }
  const headerRaw = text.slice(start, braceStart).trim();
  const bodyBaseLine = baseLine + lineAtOffset(text, braceStart + 1) - 1;
  let depth = 0;
  inString = null;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') {
        return fail(`cannot verify: backslash escape in generated header at line ${startLine}`);
      }
      if (ch === '\n') {
        return fail(`cannot verify: unclosed string in generated header at line ${startLine}`);
      }
      if (ch === inString) inString = null;
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) return fail(`cannot verify: unclosed comment at line ${startLine}`);
      i = close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      return { headerRaw, body: text.slice(braceStart + 1, i), bodyBaseLine, endIndex: i + 1 };
    }
    i++;
  }
  return fail(`cannot verify: unclosed block starting at line ${startLine}`);
}

function parseSingleGeneratedRule(
  headerRaw: string,
  body: string,
  ruleLine: number,
  bodyBaseLine: number,
  supportsLayer: GeneratedSupportsLayer | undefined,
  supportsHeader: string | undefined,
  order: number,
): { readonly rule?: GeneratedCssRule; readonly error?: GeneratedCssViolation } {
  if (headerRaw.startsWith('@')) {
    return {
      error: makeViolation(
        ruleLine,
        `cannot verify: unsupported at-rule "${headerRaw}" at line ${ruleLine}`,
      ),
    };
  }
  const selectors: string[] = [];
  for (const part of headerRaw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || !parseGeneratedSelector(trimmed)) {
      return {
        error: makeViolation(
          ruleLine,
          `cannot verify: non-generated selector "${trimmed || headerRaw}" at line ${ruleLine}`,
        ),
      };
    }
    selectors.push(trimmed);
  }
  const parsedBody = parseGeneratedRuleBody(body, bodyBaseLine);
  if (parsedBody.error) return { error: parsedBody.error };
  const normalizedHeader = selectors.join(', ');
  return {
    rule: {
      selectors,
      nsDeclarations: parsedBody.nsDeclarations,
      supportsLayer,
      sourceHeader: supportsHeader ? `${supportsHeader} { ${normalizedHeader} }` : normalizedHeader,
      line: ruleLine,
      order,
    },
  };
}

/**
 * Parse a contiguous NetScript-generated CSS block strictly against NetScript's emitted grammar.
 * In `strict` mode (marked blocks), any grammar mismatch records a violation.
 * In `prefix` mode (unmarked pre-marker files), stops at the first non-generated block and
 * returns `splitOffset` so everything from `splitOffset` onward is scanned as app CSS.
 */
export function parseGeneratedBlock(
  text: string,
  baseLine: number,
  mode: 'strict' | 'prefix',
  startOrder = 0,
): {
  readonly rules: readonly GeneratedCssRule[];
  readonly violations: readonly GeneratedCssViolation[];
  readonly splitOffset: number;
  readonly nextOrder: number;
} {
  const rules: GeneratedCssRule[] = [];
  const violations: GeneratedCssViolation[] = [];
  let order = startOrder;
  let i = 0;
  const stop = (offset: number, err?: GeneratedCssViolation) => {
    if (mode === 'strict' && err) violations.push(err);
    return { rules, violations, splitOffset: offset, nextOrder: order };
  };

  while (i < text.length) {
    const skipped = skipWsAndComments(text, i, baseLine);
    if (skipped.error) return stop(i, skipped.error);
    i = skipped.index;
    if (i >= text.length) break;

    const blockStart = i;
    const blockLine = baseLine + lineAtOffset(text, blockStart) - 1;
    const block = readBalancedBlock(text, blockStart, baseLine);
    if (block.error) return stop(blockStart, block.error);

    if (block.headerRaw.startsWith('@')) {
      const normalizedHeader = block.headerRaw.replace(/\s+/g, ' ').trim();
      const layer = GENERATED_SUPPORTS_HEADERS[normalizedHeader];
      if (!layer) {
        return stop(
          blockStart,
          makeViolation(
            blockLine,
            `cannot verify: unsupported at-rule "${normalizedHeader}" inside generated block at line ${blockLine}`,
          ),
        );
      }

      const nestedRules: GeneratedCssRule[] = [];
      let nestedOrder = order;
      let j = 0;
      while (j < block.body.length) {
        const innerSkip = skipWsAndComments(block.body, j, block.bodyBaseLine);
        if (innerSkip.error) return stop(blockStart, innerSkip.error);
        j = innerSkip.index;
        if (j >= block.body.length) break;
        const innerLine = block.bodyBaseLine + lineAtOffset(block.body, j) - 1;
        const innerBlock = readBalancedBlock(block.body, j, block.bodyBaseLine);
        if (innerBlock.error) return stop(blockStart, innerBlock.error);
        const parsedInner = parseSingleGeneratedRule(
          innerBlock.headerRaw,
          innerBlock.body,
          innerLine,
          innerBlock.bodyBaseLine,
          layer,
          normalizedHeader,
          nestedOrder,
        );
        if (parsedInner.error || !parsedInner.rule) return stop(blockStart, parsedInner.error);
        nestedRules.push(parsedInner.rule);
        nestedOrder++;
        j = innerBlock.endIndex;
      }
      rules.push(...nestedRules);
      order = nestedOrder;
      i = block.endIndex;
      continue;
    }

    const parsedRule = parseSingleGeneratedRule(
      block.headerRaw,
      block.body,
      blockLine,
      block.bodyBaseLine,
      undefined,
      undefined,
      order,
    );
    if (parsedRule.error || !parsedRule.rule) return stop(blockStart, parsedRule.error);
    rules.push(parsedRule.rule);
    order++;
    i = block.endIndex;
  }

  return { rules, violations, splitOffset: text.length, nextOrder: order };
}
