/** Shared types and RFC 0026 limits for `deno task docs:grade`. */

export type GradeRuleId = 'R1' | 'R2' | 'R3' | 'R4' | 'R6' | 'R7' | 'R8' | 'R9' | 'R10';

export type GradeStatus = 'PASS' | 'WARN' | 'FAIL' | 'SOURCE ONLY';

export interface GradeFinding {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface GradeRuleResult {
  readonly rule: GradeRuleId;
  readonly name: string;
  readonly status: GradeStatus;
  readonly summary: string;
  readonly findings: readonly GradeFinding[];
}

export interface GradeReport {
  readonly schemaVersion: 1;
  readonly file: string;
  readonly ok: boolean;
  readonly rules: readonly GradeRuleResult[];
}

export type PageType =
  | 'home'
  | 'start'
  | 'tutorial'
  | 'overview'
  | 'guide'
  | 'concept'
  | 'decision'
  | 'utility'
  | 'reference'
  | 'command';

/**
 * Word limits from `rfcs/0026-presentation-docs-grading-and-landing-revamp.md`. A command page has the
 * limit of the other reference pages.
 */
export const WORD_LIMITS: Readonly<Record<PageType, number>> = Object.freeze({
  home: 900,
  start: 650,
  tutorial: 900,
  overview: 400,
  guide: 600,
  concept: 900,
  decision: 700,
  utility: 800,
  reference: 1200,
  command: 1200,
});

/** Pages between 100% and 125% of their limit pass with a warning; above 125% fail. */
export const WORD_LIMIT_CEILING_FACTOR = 1.25;

export interface PageOptions {
  readonly file: string;
  readonly source: string;
  readonly content: string;
  readonly key: string;
}

export function verdict(
  rule: GradeRuleId,
  name: string,
  findings: GradeFinding[],
  summary: string,
): GradeRuleResult {
  return {
    rule,
    name,
    status: findings.length ? 'FAIL' : 'PASS',
    summary: findings.length ? `${findings.length} findings` : summary,
    findings,
  };
}
