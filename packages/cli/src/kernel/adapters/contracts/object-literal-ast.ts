/**
 * Lightweight, comment- and string-aware scanner for TypeScript object literals.
 *
 * Shared by `contract-source.ts` and `router-source.ts` so `contract add-route`,
 * `contract inspect`, and `service add-handler` handle nested resource groups and
 * custom contract builders accurately without fragile top-level regexes (`#2922`).
 *
 * @module
 */

/** One immediate property inside a `{ ... }` object literal. */
export interface ObjectLiteralProperty {
  /** Property identifier name. */
  readonly key: string;
  /** Offset of the property key start in the full source string. */
  readonly keyStart: number;
  /** Offset of the value start (after `:` and whitespace; equals `keyStart` for shorthand). */
  readonly valueStart: number;
  /** Exclusive offset of the value end (before trailing `,` or closing `}`). */
  readonly valueEnd: number;
  /** Raw trimmed property value slice. */
  readonly valueText: string;
  /** True when written as `{ customers }` shorthand rather than `{ customers: ... }`. */
  readonly shorthand: boolean;
}

const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/;

/** Validate a flat or dot-qualified procedure path (e.g. `createOrder` or `customers.setDefault`). */
export function parseQualifiedProcedureName(procedure: string): readonly string[] {
  const segments = procedure.split('.');
  if (segments.length === 0 || segments.some((segment) => !IDENTIFIER_RE.test(segment))) {
    throw new Error(
      `Invalid procedure name "${procedure}". Expected a TypeScript identifier or dot-separated path (e.g. "customers.setDefaultBillingContact").`,
    );
  }
  return segments;
}

/** Advance past whitespace, `//` line comments, and `/* ... *\/` block comments. */
export function skipTrivia(source: string, index: number, limit: number = source.length): number {
  let i = index;
  while (i < limit) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < limit && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < limit && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i = Math.min(limit, i + 2);
      continue;
    }
    break;
  }
  return i;
}

/** Skip a string/template literal starting at `index` and return the index just after its closing quote. */
function skipStringLiteral(source: string, index: number, limit: number): number {
  const quote = source[index];
  let i = index + 1;
  while (i < limit) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (quote === '`' && ch === '$' && source[i + 1] === '{') {
      const end = findMatchingDelimiter(source, i + 1, '{', '}', limit);
      i = end + 1;
      continue;
    }
    if (ch === quote) return i + 1;
    i++;
  }
  return limit;
}

/** Find the closing delimiter matching `source[open]` while skipping strings and comments. */
export function findMatchingDelimiter(
  source: string,
  open: number,
  openChar: '{' | '(' | '[',
  closeChar: '}' | ')' | ']',
  limit: number = source.length,
): number {
  if (open < 0 || open >= limit || source[open] !== openChar) {
    throw new Error(`Expected opening '${openChar}' delimiter.`);
  }
  let depth = 0;
  let i = open;
  while (i < limit) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < limit && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < limit && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i = Math.min(limit, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipStringLiteral(source, i, limit);
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar && --depth === 0) return i;
    i++;
  }
  throw new Error(`Closing '${closeChar}' delimiter was not found.`);
}

/** Parse all immediate top-level properties of the object literal spanning `open..close`. */
export function parseObjectLiteralProperties(
  source: string,
  open: number,
  close: number,
): ObjectLiteralProperty[] {
  const props: ObjectLiteralProperty[] = [];
  let i = skipTrivia(source, open + 1, close);

  while (i < close) {
    if (source[i] === ',') {
      i = skipTrivia(source, i + 1, close);
      continue;
    }
    // Skip spread elements `...otherGroup`
    if (source[i] === '.' && source[i + 1] === '.' && source[i + 2] === '.') {
      i = skipValueExpression(source, i + 3, close);
      if (i < close && source[i] === ',') i++;
      i = skipTrivia(source, i, close);
      continue;
    }

    const keyStart = i;
    let key: string | undefined;
    if (source[i] === "'" || source[i] === '"') {
      const end = skipStringLiteral(source, i, close);
      key = source.slice(i + 1, end - 1);
      i = end;
    } else if (/[A-Za-z_$]/.test(source[i] ?? '')) {
      let end = i + 1;
      while (end < close && /[\w$]/.test(source[end] ?? '')) end++;
      key = source.slice(i, end);
      i = end;
    } else {
      // Computed key `[expr]: ...` or unsupported syntax — advance cleanly to next comma
      i = skipValueExpression(source, i, close);
      if (i < close && source[i] === ',') i++;
      i = skipTrivia(source, i, close);
      continue;
    }

    const afterKey = skipTrivia(source, i, close);
    if (afterKey < close && source[afterKey] === ':') {
      const valueStart = skipTrivia(source, afterKey + 1, close);
      const valueEnd = skipValueExpression(source, valueStart, close);
      props.push({
        key,
        keyStart,
        valueStart,
        valueEnd,
        valueText: source.slice(valueStart, valueEnd).trim(),
        shorthand: false,
      });
      i = valueEnd < close && source[valueEnd] === ',' ? valueEnd + 1 : valueEnd;
    } else if (afterKey === close || source[afterKey] === ',') {
      props.push({
        key,
        keyStart,
        valueStart: keyStart,
        valueEnd: i,
        valueText: key,
        shorthand: true,
      });
      i = afterKey < close && source[afterKey] === ',' ? afterKey + 1 : afterKey;
    } else {
      // Method shorthand `foo() { ... }` — advance past value expression cleanly
      const valueEnd = skipValueExpression(source, afterKey, close);
      props.push({
        key,
        keyStart,
        valueStart: afterKey,
        valueEnd,
        valueText: source.slice(afterKey, valueEnd).trim(),
        shorthand: false,
      });
      i = valueEnd < close && source[valueEnd] === ',' ? valueEnd + 1 : valueEnd;
    }
    i = skipTrivia(source, i, close);
  }
  return props;
}

/** Advance from `start` until a top-level `,` or `limit`, respecting nested delimiters/strings/comments. */
function skipValueExpression(source: string, start: number, limit: number): number {
  let i = start;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  while (i < limit) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < limit && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < limit && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i = Math.min(limit, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipStringLiteral(source, i, limit);
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') {
      if (braceDepth === 0) break;
      braceDepth--;
    } else if (ch === '(') parenDepth++;
    else if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
    } else if (ch === '[') bracketDepth++;
    else if (ch === ']') {
      if (bracketDepth > 0) bracketDepth--;
    } else if (ch === ',' && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      break;
    }
    i++;
  }
  return i;
}

/**
 * Insert a formatted property block inside an object literal spanning `open..close`, ensuring a
 * trailing comma on any preceding property and preserving clean line indentation.
 */
export function insertIntoObjectLiteral(
  source: string,
  open: number,
  close: number,
  entry: string,
): string {
  const beforeClose = source.slice(open + 1, close);
  const trimmedBefore = beforeClose.trimEnd();
  const isEmpty = trimmedBefore.trim().length === 0;

  if (isEmpty) {
    const closeLineStart = source.lastIndexOf('\n', close) + 1;
    const closePrefix = source.slice(closeLineStart, close);
    const closeIndent = /^\s*$/.test(closePrefix) ? closePrefix : '';
    const inner = `\n${entry}\n${closeIndent}`;
    return `${source.slice(0, open + 1)}${inner}${source.slice(close)}`;
  }

  // Ensure the last existing property has a trailing comma before appending
  const lastNonWsIdx = open + 1 + trimmedBefore.length - 1;
  const needsComma = source[lastNonWsIdx] !== ',';
  const withComma = needsComma
    ? `${source.slice(0, lastNonWsIdx + 1)},${source.slice(lastNonWsIdx + 1, close)}`
    : source.slice(0, close);

  const lineStart = withComma.lastIndexOf('\n') + 1;
  const closePrefix = withComma.slice(lineStart);
  const insertAt = /^\s*$/.test(closePrefix) ? lineStart : withComma.length;
  const separator = insertAt === withComma.length && !withComma.endsWith('\n') ? '\n' : '';
  return `${withComma.slice(0, insertAt)}${separator}${entry}\n${withComma.slice(insertAt)}${
    source.slice(close)
  }`;
}

/** Return the leading whitespace indentation of the line containing `offset`. */
export function lineIndentation(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', offset) + 1;
  const match = source.slice(lineStart, offset).match(/^(\s*)/);
  return match ? match[1] : '';
}
