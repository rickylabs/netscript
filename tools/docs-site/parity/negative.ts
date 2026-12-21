import { join } from 'node:path';
import { articleDiff } from './articles.ts';
import { type Comparison, inventory, readPages } from './compare.ts';
import { filesUnder, NEXT, PREVIEW } from './files.ts';
import { logical } from './links.ts';

export function requireDiagnostic(observed: string | undefined, expected: string): string {
  if (!observed?.startsWith(expected)) {
    throw new Error('Expected ' + expected + ', got ' + (observed ?? 'a passing check'));
  }
  console.log(observed);
  return observed;
}

/** Each mutation starts with the same passing article or an untouched part of the archive. */
export async function controls(
  root: string,
  preview: string,
  url: string,
  comparison: Comparison,
): Promise<string[]> {
  if (comparison.differences.length) throw new Error('Controls require passing parity');
  const results: string[] = [];
  const path = '/web-layer/builders/';
  const fixture = await Deno.makeTempDir();
  const file = join(fixture, path, 'index.html');
  await Deno.mkdir(join(fixture, path), { recursive: true });
  try {
    const original = await Deno.readTextFile(join(preview, path, 'index.html'));
    const parse = async (html: string) => {
      await Deno.writeTextFile(file, html);
      return (await readPages(fixture))[path].article!;
    };
    const before = await parse(original);
    for (
      const [kind, pattern] of [['heading', /<h2\b[^>]*>[\s\S]*?<\/h2>/], [
        'code',
        /<pre\b[^>]*>[\s\S]*?<\/pre>/,
      ]] as const
    ) {
      const after = await parse(original.replace(pattern, ''));
      const diff = articleDiff(path, before, after);
      const position = before.findIndex((t) =>
        t[0] === kind && (kind === 'code' || t[1] === 'h2')
      ) + 1;
      results.push(
        requireDiagnostic(diff, path + ' at position ' + position + ': expected ' + kind + ' '),
      );
    }
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }

  const dropped = 'design-system/components/button/index.html';
  const copy = join(preview, dropped);
  const saved = await Deno.readFile(copy);
  try {
    await Deno.remove(copy);
    const errors = inventory(comparison.baseline.files, await filesUnder(preview));
    if (errors.length !== 1) throw new Error('Unexpected inventory errors ' + errors);
    results.push(requireDiagnostic(errors[0], 'Missing /design-system/components/button/'));
  } finally {
    await Deno.writeFile(copy, saved);
  }

  const browser = await new Deno.Command('node', {
    args: ['tools/fresh-ui-browser/docs-tests/explorer-escape.mjs', url],
    stderr: 'inherit',
  }).output();
  if (!browser.success) throw new Error('Explorer control did not reach HTTP 200');
  const actual = new URL(new TextDecoder().decode(browser.stdout).trim());
  if (actual.origin !== new URL(url).origin || actual.pathname !== NEXT) {
    throw new Error('Unexpected control target ' + actual);
  }
  let escape: string | undefined;
  try {
    logical(actual.pathname, PREVIEW, '/explore/');
  } catch (e) {
    escape = (e as Error).message;
  }
  results.push(requireDiagnostic(escape, '/explore/ mount escape ') + ' (HTTP 200)');

  const source = 'docs/site/orchestration-runtime/cli-scaffold.md';
  const filePath = join(root, source);
  const good = await Deno.readTextFile(filePath);
  try {
    await Deno.writeTextFile(filePath, good.replace('concept:quickstart', 'concept:parity-absent'));
    const proc = await new Deno.Command(Deno.execPath(), {
      cwd: join(root, 'docs/site'),
      args: ['task', 'lume'],
    }).output();
    const log = new TextDecoder().decode(proc.stderr);
    if (proc.success || !log.includes('/orchestration-runtime/cli-scaffold.md')) {
      throw new Error('Expected compiler failure in ' + source + ' ' + log.slice(-500));
    }
    results.push(
      source + ' ' +
        requireDiagnostic(
          log.match(/xref: unknown key [^\n]+/)?.[0],
          'xref: unknown key "concept:parity-absent"',
        ),
    );
  } finally {
    await Deno.writeTextFile(filePath, good);
  }
  return results;
}
