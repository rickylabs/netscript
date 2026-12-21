/** Parser context retained for the grading tools and their fixtures only. */
import type { CodeCheck } from './code/pass.ts';
import type { Problems } from './problems.ts';
import type { VersionTokens } from './tokens.ts';
export interface SiteOptions {
  /** Root of the repository. Messages name files relative to it. */
  readonly repoRoot: string;
  readonly generatedKeys?: ReadonlySet<string>;
  /** Address of the built site, with a slash at its end. */
  readonly baseUrl: string;
  readonly channel?: 'stable' | 'canary' | 'next';
  readonly preview: boolean;
  readonly tokens: VersionTokens;
  /** Compiles the code blocks. Without it, the pages have no types. */
  readonly codeCheck?: CodeCheck;
}

export interface PassContext {
  readonly repoRoot: string;
  readonly generatedKeys?: ReadonlySet<string>;
  readonly version: string;
  readonly codeCheck?: CodeCheck;
  readonly baseUrl: string;
  /** Folder of the Markdown files, as messages name it. */
  readonly contentDir: string;
  readonly problems: Problems;
}
