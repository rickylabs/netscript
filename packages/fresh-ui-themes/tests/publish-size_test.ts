import { assert, assertEquals } from '@std/assert';

// JSR rejects a package version whose uncompressed file set exceeds 5 MB.
const PUBLISH_BUDGET_BYTES = 5_000_000;

Deno.test('fresh-ui-themes native publish file set stays below five MB', async () => {
  const root = new URL('../', import.meta.url);
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['publish', '--dry-run', '--allow-dirty'],
    cwd: root,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
    env: { NO_COLOR: '1' },
  }).output();
  const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
  assertEquals(result.code, 0, output);
  const files = [...output.matchAll(/^\s+(file:\/\/.+) \([^\n]+\)$/gm)].map((match) => match[1]);
  const names = files.map((url) => url.slice(url.lastIndexOf('/') + 1)).sort();
  assertEquals(names, ['README.md', 'deno.json', 'mod.ts', 'themes.generated.ts']);
  const sizes = await Promise.all(files.map(async (url) => (await Deno.stat(new URL(url))).size));
  const bytes = sizes.reduce((sum, size) => sum + size, 0);
  console.log(JSON.stringify({ package: '@netscript/fresh-ui-themes', bytes, budget: 5_000_000 }));
  assert(
    bytes <= PUBLISH_BUDGET_BYTES,
    `Published payload ${bytes} exceeds ${PUBLISH_BUDGET_BYTES} bytes`,
  );
});
