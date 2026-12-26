/**
 * Character references in attribute values.
 *
 * @module
 */

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** Matches what a reader takes for a reference. An `&` on its own, as in a URL, is text. */
const REFERENCE_RE = /&(#?[0-9A-Za-z]+);/g;
const NUMERIC_RE = /^#(?:([0-9]{1,7})|[xX]([0-9A-Fa-f]{1,6}))$/;

function decodeOne(name: string): string | undefined {
  if (Object.hasOwn(NAMED, name)) return NAMED[name];
  const match = NUMERIC_RE.exec(name);
  if (!match) return undefined;
  const code = match[1] === undefined ? Number.parseInt(match[2]!, 16) : Number(match[1]);
  const isSurrogate = code >= 0xd800 && code <= 0xdfff;
  return code === 0 || isSurrogate || code > 0x10ffff ? undefined : String.fromCodePoint(code);
}

/**
 * Replaces the five named and the numeric references, each one once.
 *
 * Returns `undefined` when the text holds any other reference.
 */
export function decodeReferences(text: string): string | undefined {
  let isValid = true;
  const decoded = text.replace(REFERENCE_RE, (reference, name: string) => {
    const character = decodeOne(name);
    if (character === undefined) isValid = false;
    return character ?? reference;
  });
  return isValid ? decoded : undefined;
}

/** Escapes a text for an attribute value in double quotes. */
export function escapeAttribute(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
