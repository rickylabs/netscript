/** Shared types and baseline constants for `docs:coverage`. */

/** Baseline commit of `next` from `docs/site/_plan/16-docs-engine-plan.md`. */
export const BASELINE_COMMIT = '3b6381ac211b96cfc1038aa81820c6c781ef00d2';

/** Expected counts at the baseline commit. */
export const BASELINE_COUNTS = {
  files: 243,
  markdown: 234,
  vento: 4,
  pageTs: 5,
  headings: 1555,
  rows: 1798,
} as const;

export const MAX_GROUP = 13;

export type CoverageTargetKind = 'page' | 'reference' | 'merged' | 'dropped';

/** A row of the coverage map: where the facts of a current page or section go. */
export interface CoverageRow {
  /** Path under `docs/site/` at the baseline, with `#anchor` for a heading. */
  readonly source: string;
  /** Number of the group that owns the row (0 to 13). */
  readonly group: number;
  readonly to?: CoverageTargetKind;
  /** Address of the new page or the reference module. Not for `dropped`. */
  readonly target?: string;
  /** Required for `dropped`. */
  readonly reason?: string;
  /** Optional rendered anchor IDs (e.g. `.vto`/`.page.ts` headings or Vento loop headings). */
  readonly renderedAnchors?: readonly string[];
}

export interface CoverageProblem {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface BaselineInventory {
  readonly commit: string;
  readonly files: readonly string[];
  readonly markdown: number;
  readonly vento: number;
  readonly pageTs: number;
  readonly headings: number;
  readonly sources: readonly string[];
}

export interface CoverageBaselineManifest {
  readonly commit: string;
  readonly files: number;
  readonly markdown: number;
  readonly vento: number;
  readonly pageTs: number;
  readonly headings: number;
  readonly rows: number;
  readonly sourcesSha256: string;
  readonly sourceGroupSha256: string;
}

export interface KnownTargets {
  readonly pages: ReadonlySet<string>;
  readonly starters: ReadonlySet<string>;
  readonly components: ReadonlySet<string>;
  readonly modules: ReadonlyMap<string, ReadonlySet<string>>;
  readonly cliCommands: ReadonlySet<string>;
}

export interface CoverageValidationResult {
  readonly ok: boolean;
  readonly commit: string;
  readonly rowCount: number;
  readonly baselineCount: number;
  readonly group?: number;
  readonly mappedCount: number;
  readonly sourcesSha256: string;
  readonly sourceGroupSha256: string;
  readonly problems: readonly CoverageProblem[];
}

export interface CoveragePrefixRule {
  readonly prefix: string;
  readonly group: number;
}

export interface CoverageOwnersConfig {
  readonly fileGroups: Readonly<Record<string, number>>;
  readonly prefixGroups: readonly CoveragePrefixRule[];
  readonly renderedAnchors: Readonly<Record<string, readonly string[]>>;
}
