import { join } from 'node:path';
import type { Pages } from './articles.ts';
import { pagefindIndex } from './pagefind.ts';
import { filesUnder } from './files.ts';

const feature = '/web-layer/builders/';
const component = '/design-system/components/parity-sample/';
const marker = 'ParityLaneExample';
const symbol = 'ParitySample';

/** The fixture lives in a git archive. Only the feature and registry own inputs. */
export async function addFixture(root: string): Promise<void> {
  await Deno.writeTextFile(
    join(root, 'docs/site/web-layer/builders.md'),
    '\n## ' + marker + '\n\nThe example returns a count.\n\n```ts\nconst exampleCount = 42;\n```\n',
    { append: true },
  );
  const path = 'packages/fresh-ui/registry/components/ui/parity-sample.tsx';
  await Deno.writeTextFile(
    join(root, path),
    `export function ParitySample({children}:{children:string}) { return <span>{children}</span>; }\n`,
  );
  const file = join(root, 'packages/fresh-ui/registry.json');
  const registry = JSON.parse(await Deno.readTextFile(file));
  registry.items.push({
    name: 'parity-sample',
    type: 'registry:component',
    author: 'NetScript',
    description: 'ParitySample displays a label.',
    registryDependencies: ['theme-seed'],
    files: [{ path, type: 'registry:component', target: '@ui/parity-sample.tsx' }],
    meta: {
      netscript: {
        kind: 'component',
        layer: 2,
        copyOwnership: 'app-owned-after-copy',
        tags: ['sample'],
      },
    },
  });
  await Deno.writeTextFile(file, JSON.stringify(registry));
}

export async function checkFixture(root: string, pages: Pages): Promise<string[]> {
  const index = await pagefindIndex(root, await filesUnder(root));
  const results: string[] = [];
  for (
    const [path, text, example] of [[feature, marker, 'const exampleCount = 42;'], [
      component,
      symbol,
      '<ParitySample',
    ]]
  ) {
    const article = pages[path]?.article ?? [];
    const twin = await Deno.readTextFile(join(root, path, 'index.md'));
    if (
      !article.some((token) => token.join(' ').includes(text)) ||
      !article.some(([tag, body]) => tag === 'code' && body.includes(example)) ||
      !twin.includes(text) || !twin.includes(example) || !index.get(path)?.includes(text)
    ) {
      throw new Error(path + ' missing ' + text + ' in article, example, Markdown or Pagefind');
    }
    results.push(path + ' ' + text + ' (article, example, twin, Pagefind)');
  }
  return results;
}
