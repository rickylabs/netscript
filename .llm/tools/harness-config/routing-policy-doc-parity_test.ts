import { assert, assertEquals, assertThrows } from '@std/assert';
import { HARNESS_CONFIG_PATH, loadHarnessConfig } from './harness-config.ts';
import { renderRoutingSummary } from './routing-matrix.ts';
import { normalizeTaskArguments } from '../maint/task-arguments.ts';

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

Deno.test('harness:config views the repository routing policy', async () => {
  const config = JSON.parse(await Deno.readTextFile('deno.json')) as {
    tasks: Record<string, string>;
  };
  assertEquals(
    config.tasks['harness:config'],
    'deno run --no-lock --allow-read .llm/tools/harness-config/routing-matrix.ts',
  );
});

Deno.test('task arguments accept one leading separator and reject every later separator', () => {
  assertEquals(normalizeTaskArguments(['--role', 'builder']), ['--role', 'builder']);
  assertEquals(normalizeTaskArguments(['--', '--role', 'builder']), ['--role', 'builder']);
  assertEquals(normalizeTaskArguments(['--']), []);
  assertThrows(
    () => normalizeTaskArguments(['--role', 'builder', '--']),
    Error,
    'Unknown argument: --',
  );
  assertThrows(
    () => normalizeTaskArguments(['--', '--', '--role', 'builder']),
    Error,
    'Unknown argument: --',
  );
});
