/** What the build prepares for the landing page. */
import type { Token } from '../content/code/highlight.ts';

/** A piece of code with one colour. The third value is the number of its type card. */
export type CodePiece = Token;

/** Pieces of a line. A kept run stays together when the line has to break. */
export interface CodeRun {
  readonly kept: boolean;
  readonly pieces: readonly CodePiece[];
}

export interface CodeLine {
  /** Spaces at the start. The next rows of a long line start behind them. */
  readonly indent: number;
  /** Names that the page uses to point at this line, from the `//@name` at its end. */
  readonly keys: readonly string[];
  readonly runs: readonly CodeRun[];
}

/** What the compiler knows about a name. */
export interface TypeCard {
  readonly signature: readonly (readonly CodePiece[])[];
  /** First sentence of the documentation. */
  readonly text?: string;
  /** The package that exports the name. */
  readonly from?: string;
}

/** An error of the compiler after the field of the contract has a new name. */
export interface RenameError {
  readonly sample: string;
  /** Both start at 0. */
  readonly line: number;
  readonly column: number;
  readonly length: number;
  readonly code: string;
  readonly message: string;
}

/** How many of each part the packages have. */
export interface Counts {
  readonly components: number;
  readonly blocks: number;
  readonly themes: number;
  /** Tools of the MCP server. */
  readonly tools: number;
  /** Functions with a description, which the search of the page knows. */
  readonly functions: number;
}

/** The answer of a model or an MCP server that turns into a view. */
export interface ViewSource {
  readonly lines: readonly CodeLine[];
  /** Number of its characters. */
  readonly size: number;
}

export interface Landing {
  readonly counts: Counts;
  readonly samples: Readonly<Record<string, readonly CodeLine[]>>;
  readonly renameErrors: readonly RenameError[];
  readonly views: Readonly<Record<string, ViewSource>>;
}
