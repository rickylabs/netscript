/**
 * Enforceable rule 7 guard: no model id literal is hardcoded in repository
 * production code outside the root `harness.config.json` and test inputs.
 * Two layers:
 *
 *  - LAYER A (exact, authoritative): the forbidden set is derived dynamically
 *    from every model `id` and `latest` glob declared in `harness.config.json`
 *    (`routing.models`). Any such value appearing in a production code file
 *    anywhere in the repository, or in this bridge's README, fails the test.
 *
 *  - LAYER B (structural): flags model-id-shaped literals in production code
 *    across the repository even if the exact string is not (yet) in
 *    `harness.config.json`. Only the three shipped AI/benchmark product
 *    surfaces (`packages/ai/`, `plugins/ai/`, `packages/bench/`) are exempted
 *    from Layer B because their product code implements LLM provider adapters
 *    and benchmark pricing tables rather than agent routing.
 */

import { assert } from '@std/assert';
import { loadHarnessConfig, REPOSITORY_ROOT } from './harness-config.ts';

// --- Layer A: exact forbidden set derived from harness.config.json -----------
const exactValues = new Set<string>();
for (const model of Object.values(loadHarnessConfig().routing.models)) {
  const value = model.id ?? model.latest;
  if (typeof value === 'string' && value.length > 0) exactValues.add(value);
}
const EXACT_FORBIDDEN: readonly string[] = [...exactValues];

// --- Layer B: structural shapes of model ids ---------------------------------
const STRUCTURAL_PATTERNS: readonly { name: string; re: RegExp }[] = [
  { name: 'model:gpt', re: /\bgpt-\d+(?:\.\d+)?/i },
  { name: 'model:opus', re: /\bopus-\d+(?:\.\d+)?/i },
  { name: 'model:fable', re: /\bfable-\d+\b/i },
  { name: 'model:claude-family', re: /\bclaude-(?:opus|sonnet|haiku|fable)-\d/i },
  { name: 'model:grok', re: /\bgrok-\d+(?:\.\d+)?/i },
  { name: 'model:glm', re: /\bglm-\d+(?:\.\d+)?/i },
  { name: 'model:gemini', re: /\bgemini-\d+(?:[.-][a-z0-9]+)/i },
  { name: 'model:slug', re: /\b(?:minimax|z-ai|x-ai|openrouter)\/[a-z0-9]/i },
];

/**
 * Product AI SDK, AI plugin, and benchmark packages own provider-adapter
 * capability checks and benchmark pricing tables rather than harness routing.
 * Layer A still applies to them; only Layer B structural matching is exempted.
 */
const LAYER_B_PRODUCT_PREFIXES: readonly string[] = [
  'packages/ai/',
  'plugins/ai/',
  'packages/bench/',
];

const SKIP_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  '.generated',
  'dist',
  'target',
  'coverage',
  '_site',
  'tests',
  'test',
  'fixtures',
  '__fixtures__',
  '_fixtures',
  'test-fixtures',
  'type-fixtures',
]);

const SKIP_REL_PREFIXES: readonly string[] = [
  '.llm/runs',
  '.llm/tmp',
  '.agents/generated',
];

const CODE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
const TEST_OR_GENERATED_FILE =
  /(?:_test|\.test|_native|_browser|\.spec|\.generated)\.[cm]?[jt]sx?$/;

interface SourceFile {
  readonly rel: string;
  readonly abs: URL;
}

async function collectProductionCode(dir: URL, prefix: string): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue;
      if (SKIP_REL_PREFIXES.some((skip) => rel === skip || rel.startsWith(`${skip}/`))) continue;
      files.push(...await collectProductionCode(new URL(`${entry.name}/`, dir), rel));
      continue;
    }
    if (!entry.isFile) continue;
    if (!CODE_EXTENSION.test(entry.name)) continue;
    if (TEST_OR_GENERATED_FILE.test(entry.name)) continue;
    files.push({ rel, abs: new URL(entry.name, dir) });
  }
  return files;
}

Deno.test('routing policy resolves to a non-trivial forbidden model set', () => {
  assert(
    EXACT_FORBIDDEN.length >= 6,
    `derived only ${EXACT_FORBIDDEN.length} forbidden model values from harness.config.json`,
  );
});

Deno.test('Layer A — no harness.config.json model literal appears in production code', async () => {
  const files = await collectProductionCode(REPOSITORY_ROOT, '');
  assert(files.length > 100, `expected whole-repo scan, found only ${files.length} files`);
  const offenders: string[] = [];
  for (const file of files) {
    const source = await Deno.readTextFile(file.abs);
    for (const literal of EXACT_FORBIDDEN) {
      if (!source.includes(literal)) continue;
      offenders.push(
        `${file.rel} hardcodes routing model "${literal}" (models live only in harness.config.json)`,
      );
    }
  }
  assert(offenders.length === 0, `Layer A violations:\n${offenders.join('\n')}`);
});

Deno.test('Layer A — bridge README does not hardcode routing model literals', async () => {
  const readme = await Deno.readTextFile(new URL('./README.md', import.meta.url));
  const offenders = EXACT_FORBIDDEN.filter((literal) => readme.includes(literal));
  assert(offenders.length === 0, `bridge README hardcodes: ${offenders.join(', ')}`);
});

Deno.test('Layer B — no model-shaped literal in production code outside product AI/bench packages', async () => {
  const files = (await collectProductionCode(REPOSITORY_ROOT, '')).filter((file) =>
    !LAYER_B_PRODUCT_PREFIXES.some((prefix) => file.rel.startsWith(prefix))
  );
  assert(files.length > 100, `expected whole-repo scan, found only ${files.length} files`);
  const offenders: string[] = [];
  for (const file of files) {
    const source = await Deno.readTextFile(file.abs);
    for (const line of source.split('\n')) {
      for (const { name, re } of STRUCTURAL_PATTERNS) {
        if (re.test(line)) {
          offenders.push(`${file.rel}: ${name} shape in \`${line.trim().slice(0, 100)}\``);
        }
      }
    }
  }
  assert(offenders.length === 0, `Layer B structural violations:\n${offenders.join('\n')}`);
});
