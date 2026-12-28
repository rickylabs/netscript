/**
 * Writes single values, attributes and scripts.
 *
 * @module
 */

import { escapeAttribute } from './characters.ts';
import { isForbiddenKey, unrepresentable } from './errors.ts';
import { isPlainAttributeText } from './expression.ts';
import { JSON_SCRIPT_TYPE } from './names.ts';
import { isReadAs } from './quoted-text.ts';

const NAME_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;
const PATH_RE = /^\/?(?:[\p{XID_Continue}~-]+(?:\/[\p{XID_Continue}~-]+)*)?$/u;

/** Writes a string of an expression. */
export function writeText(value: string): string {
  const plain = value.replaceAll('\\', '\\\\').replaceAll('\0', '\\u0000')
    .replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t');
  const escaped = plain.replaceAll("'", "\\'");
  // Quotes inside `${…}` need no escape. An open `${` would hide the end of the text.
  const text = [plain, escaped].find((text) => isReadAs(text, "'", value)) ??
    escaped.replaceAll('${', '\\u0024{');
  return `'${text}'`;
}

/** Writes a number of an expression. */
export function writeNumber(value: number): string {
  if (!Number.isFinite(value)) throw unrepresentable('A number that is not finite');
  return JSON.stringify(value);
}

/** Writes a path, or returns nothing when it has characters that need the map notation. */
export function writePath(path: string): string | undefined {
  if (path === '') return '$this';
  const isPlain = PATH_RE.test(path) && path !== 'this' && !path.startsWith('this/') &&
    !path.split('/').some(isForbiddenKey);
  return isPlain ? `$${path}` : undefined;
}

/** Writes a map with an entry for each value that is given. */
export function writeMap(
  value: Readonly<Record<string, unknown>>,
  write: (value: unknown, key: string) => string,
): string {
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
  const written = entries.map(([key, entry]) =>
    `${NAME_RE.test(key) ? key : writeText(key)}: ${write(entry, key)}`
  );
  return `{${written.join(', ')}}`;
}

/** Tells whether a name can stand before the `(` or the `:` of a call. */
export function isCallName(name: string): boolean {
  return NAME_RE.test(name);
}

/** An attribute value as it stands in a document: a text, or an expression in braces. */
export type AttributeSource = { readonly text: string } | { readonly expression: string };

/** Writes an attribute with a space before it. */
export function writeAttribute(name: string, value: AttributeSource): string {
  const isText = 'text' in value && isPlainAttributeText(value.text) && !value.text.includes('\0');
  const content = 'expression' in value ? value.expression : writeText(value.text);
  return ` ${name}="${escapeAttribute(isText ? value.text : `{${content}}`)}"`;
}

/** Writes an attribute that holds a name. A document reads it as it stands, also with braces. */
export function writeName(name: string, text: string): string {
  if (text === '' || text.includes('\0')) throw unrepresentable(`This value of "${name}"`);
  return ` ${name}="${escapeAttribute(text)}"`;
}

/** Writes a script with JSON. No `<` stays in it, so the content cannot close the element. */
export function writeScript(value: unknown, attribute: string, indent: string): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw unrepresentable('A value without a JSON form');
  return `${indent}<script type="${JSON_SCRIPT_TYPE}"${attribute}>${
    json.replaceAll('<', '\\u003c')
  }</script>`;
}
