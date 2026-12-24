/** The colours of code. The page, the commands and the type cards use the same ones. */
import type { Syntax } from '../content/code/highlight.ts';

/** The class of a piece of code, or nothing when it has the colour of the text. */
export function pieceClass(syntax: Syntax | '' = ''): string | undefined {
  return syntax ? `c-${syntax}` : undefined;
}
