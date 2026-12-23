/** The colours of code. The page and the type cards use the same ones. */

/** Functions and properties keep the colour of the text. */
const PLAIN = new Set(['', 'function', 'property']);

/** The class of a piece of code, or nothing when it has the colour of the text. */
export function pieceClass(syntax = ''): string | undefined {
  return PLAIN.has(syntax) ? undefined : `c-${syntax === 'tag' ? 'type' : syntax}`;
}
