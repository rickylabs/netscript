import { type ModuleEdits } from './module-edits.ts';

/** App-owned text files held in memory; a codemod never reads or writes the filesystem. */
export interface AppSnapshot {
  /** App files by path relative to the app root, with forward slashes. */
  readonly files: ReadonlyMap<string, string>;
  /** Files at the enclosing workspace root, by file name. Empty for a standalone app. */
  readonly workspace: ReadonlyMap<string, string>;
}

/** Everything one codemod wants to change, before any write. */
export interface AppCodemodResult {
  readonly files: ReadonlyMap<string, string>;
  readonly workspace: ReadonlyMap<string, string>;
  /** Code that needs a manual change first. Any entry blocks the whole migration. */
  readonly diagnostics: readonly string[];
  /** Follow-up advice that does not block the migration. */
  readonly notes: readonly string[];
}

/** One versioned app migration. Running it on its own output must change nothing. */
export interface AppCodemod {
  readonly name: string;
  migrate(app: AppSnapshot): AppCodemodResult;
}

/** Per-file source rewrite over collected edits. */
export type SourceRewrite = (path: string, edits: ModuleEdits) => void;

/** Dependency import maps can live in either Deno configuration dialect. */
export const DENO_CONFIG = /^deno\.jsonc?$/;
