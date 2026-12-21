import type { Token } from './highlight.ts';

/** A line of a code block as the page shows it. */
export interface CodeLine {
  readonly tokens: readonly Token[];
  /** Number beside the line. A command and its output have none. */
  readonly number?: number;
  /** The reader looks at this line first. */
  readonly focus?: boolean;
  /** The line exists in one of two versions only, or the compiler rejects it. */
  readonly change?: 'added' | 'removed' | 'wrong';
  /** A command starts with `$`. The text of a command that continues starts with a space. */
  readonly prompt?: '$' | ' ';
  /** Anchor of the line, when a type card links to it. */
  readonly id?: string;
}

/** A file, a command or an output. */
export interface CodeFile {
  readonly kind: 'file' | 'terminal' | 'output';
  /** Path of the file in the example project, or the label of a command. */
  readonly name?: string;
  readonly language: string;
  readonly lines: readonly CodeLine[];
}

/** One of the states of an example that the reader switches between. */
export interface ExampleCase {
  readonly label: string;
  readonly lines: readonly CodeLine[];
  /** The message of the compiler below the line that it rejects. Lines count from 0. */
  readonly error?: { readonly line: number; readonly message: string; readonly cause?: string };
}

/** What a page shows in the place of one block of code. */
export type CodeBlock = CodeView | {
  readonly type: 'check';
  /** Day of the last type check without an error, such as "2026-12-19". */
  readonly day: string;
  readonly version: string;
};

export type CodeView =
  & {
    /** Unique on the page. */
    readonly id: string;
    /** Type cards that this block is the first to use. */
    readonly cards: readonly TypeCard[];
    /** Address of the `TypeData` of the page. */
    readonly data?: string;
  }
  & (
    | {
      readonly type: 'files';
      readonly files: readonly CodeFile[];
      readonly initialRuntime?: string;
    }
    | {
      readonly type: 'changes';
      readonly file: CodeFile;
      readonly versions: readonly [before: string, after: string];
    }
    | { readonly type: 'cases'; readonly name?: string; readonly cases: readonly ExampleCase[] }
  );

/** The type of a name, as an editor shows it. */
export interface TypeCard {
  readonly id: number;
  readonly name: string;
  readonly signature: readonly (readonly Token[])[];
  /** The first sentence of its documentation. */
  readonly docs?: string;
  /** The file or package that defines the name, with its page if it has one. */
  readonly source: string;
  readonly href?: string;
  /** The data of the page has the type with every member. */
  readonly more?: boolean;
  /** Number of the definition in the data of the page. */
  readonly definition?: number;
}

/** The lines around a definition in another file of the example project. */
export interface Definition {
  readonly file: string;
  /** Address of the complete file. */
  readonly href?: string;
  /** The first line is the definition. */
  readonly lines: readonly (readonly Token[])[];
}

/** What the browser loads when the reader opens a full type or a definition. */
export interface TypeData {
  readonly types: Readonly<Record<number, readonly (readonly Token[])[]>>;
  readonly definitions: readonly Definition[];
}
