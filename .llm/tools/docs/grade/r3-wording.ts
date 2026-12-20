/** R3 Wording: run docs:copy rules including version and docs/content issue-or-rfc rules. */
import { checkCopy, rulesForPath } from '../copy-policy.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export interface R3Options {
  readonly file: string;
  readonly source: string;
}

/** Grade one Markdown page against R3 (Wording). */
export function checkR3Wording(options: R3Options): GradeRuleResult {
  const { file, source } = options;
  const rules = rulesForPath(file);
  const raw = checkCopy(source, rules);
  const findings: GradeFinding[] = raw.map((f) => ({
    file,
    line: f.line,
    message: `Rule "${f.rule}" (${f.ref}) matched "${f.text}". ${f.fix}`,
  }));

  return {
    rule: 'R3',
    name: 'Wording',
    status: findings.length > 0 ? 'FAIL' : 'PASS',
    summary: findings.length > 0
      ? `${findings.length} copy finding${findings.length === 1 ? '' : 's'}`
      : `0 findings across ${rules.length} wording rules`,
    findings,
  };
}
