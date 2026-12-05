import { assert, assertEquals } from '@std/assert';
import { HARNESS_CONFIG_PATH, loadHarnessConfig } from './routing-policy.ts';
import { renderRoutingSummary } from './cli/routing-matrix.ts';

const LANE_POLICY = '.llm/harness/workflow/lane-policy.md';

function generatedBlock(source: string, name: string): string {
  const start = `<!-- generated-${name}:start -->`;
  const end = `<!-- generated-${name}:end -->`;
  const from = source.indexOf(start);
  const to = source.indexOf(end);
  if (from < 0 || to < from) throw new Error(`missing generated ${name} markers`);
  return source.slice(from + start.length, to);
}

/** Markdown rewrapping changes only whitespace, so parity compares whitespace-collapsed text. */
function collapse(markdown: string): string {
  return markdown.replace(/\s+/g, ' ').trim();
}

Deno.test('lane-policy summary block matches the routing policy', async () => {
  const source = await Deno.readTextFile(LANE_POLICY);
  assertEquals(
    collapse(generatedBlock(source, 'routing-summary')),
    collapse(renderRoutingSummary(loadHarnessConfig().routing)),
  );
});

Deno.test('lane-policy links harness.config.json and keeps no second routing table', async () => {
  const source = await Deno.readTextFile(LANE_POLICY);
  assert(source.includes(`](../../../${HARNESS_CONFIG_PATH})`));
  assertEquals(/\.harness\/|harness\.toml|routing\.json/.test(source), false);
  for (const retired of ['generated-workload-matrix', 'generated-coordinator-matrix']) {
    assertEquals(source.includes(retired), false, retired);
  }
  // Opus and Sol are latest globs: no pinned version may appear in the prose.
  assertEquals(/claude-opus-\d|gpt-\d+(?:\.\d+)?-sol/.test(source), false);
});

Deno.test('AGENTS.md names harness.config.json as the routing authority', async () => {
  const agents = await Deno.readTextFile('AGENTS.md');
  const bullet = agents.slice(agents.indexOf('**Routing is data, not prose.**')).slice(0, 600);
  assert(bullet.includes('`harness.config.json`'));
  assertEquals(/\.harness\/|harness\.toml|routing\.json/.test(bullet), false);
});
