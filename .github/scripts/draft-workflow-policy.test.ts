import { assertEquals } from '@std/assert';
import { checkCiWorkflows } from '../../.llm/tools/fitness/check-ci-workflows.ts';

const ROOT = new URL('../../', import.meta.url).pathname;

// Draft gating, ready_for_review activity filters, main/next branch parity, concurrency
// contracts, and capability-vector tokens are centrally enforced by F-23
// (`.llm/tools/fitness/check-ci-workflows.ts` + `ci-workflow-policy.json`).
Deno.test('draft, branch-parity, and workflow hygiene policies pass F-23', async () => {
  const report = await checkCiWorkflows(ROOT);
  assertEquals(report.findings, [], JSON.stringify(report.findings, null, 2));
  assertEquals(report.ok, true);
});
