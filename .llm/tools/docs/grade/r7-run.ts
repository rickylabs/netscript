/** R7 compares saved evidence. Grading never executes the page. */
import { join } from '@std/path';
import { readJson } from '../page-source.ts';
import { extractSteps, verifyReceipt } from '../run-page.ts';
import { type GradeRuleResult, type PageOptions, verdict } from './types.ts';

export async function checkR7Run(
  { file, source, content, key }: PageOptions,
): Promise<GradeRuleResult> {
  const path = join(content, '_data/runs', key + '.json');
  const steps = extractSteps(source);
  const issues = await verifyReceipt(key, steps, await readJson(path));
  return verdict(
    'R7',
    'Run',
    issues.map((p) => ({ ...p, file, message: `${p.message} (${path})` })),
    `${steps.filter((s) => !s.skip).length} steps passed, ${
      steps.filter((s) => s.skip).length
    } skipped`,
  );
}
