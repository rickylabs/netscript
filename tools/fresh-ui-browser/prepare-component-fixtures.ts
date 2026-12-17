import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

// The owned webServer invokes this from its generated app before starting Vite.
const app = process.cwd();
const repository = fileURLToPath(new URL('../../', import.meta.url));
for (const item of ['message', 'markdown']) {
  const result = spawnSync('deno', [
    'run',
    '-A',
    '--frozen',
    'packages/cli/bin/netscript-dev.ts',
    'ui:add',
    item,
    '--force',
    '--project-root',
    app,
  ], { cwd: repository, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`Cannot install browser fixture dependency ${item}`);
}
const config = JSON.parse(readFileSync(join(app, 'deno.json'), 'utf8')) as {
  imports: Record<string, string>;
};
if (config.imports['highlight.js'] !== 'npm:highlight.js@^11') {
  throw new Error('Message/CodeBlock and Markdown must share the highlight.js ^11 import mapping');
}
mkdirSync(join(app, 'browser-fixtures'), { recursive: true });
writeFileSync(
  join(app, 'browser-fixtures/test-code-block.ts'),
  readFileSync(new URL('./fixtures/code-block-rerender.ts.template', import.meta.url)),
);

const negative = process.env.FRESH_UI_CODE_NEGATIVE_CONTROL;
if (negative !== undefined && negative !== '1') {
  throw new Error('FRESH_UI_CODE_NEGATIVE_CONTROL must be 1 when set');
}
if (negative === '1') {
  // Mutate only the generated fixture copy; the unchanged call-count assertions must go red.
  const path = join(app, 'components/ui/code-block.tsx');
  const source = readFileSync(path, 'utf8');
  const withoutMemo = source.replace(
    /const highlighted = useMemo\(\s*\(\)\s*=>\s*([\s\S]*?),\s*\[source, language\],\s*\);/,
    'const highlighted = $1;',
  );
  if (withoutMemo === source) throw new Error('No-memo negative control did not match CodeBlock');
  writeFileSync(path, withoutMemo);
}

// Generate a real data-bound page with `ui:add page --island`, bound to a controllable client, so
// the query cases and the /query-fixture route run exactly what the CLI ships.
writeFileSync(
  join(app, 'lib/users.ts'),
  readFileSync(new URL('./fixtures/users-client.ts.template', import.meta.url)),
);
const contracts = join(app, '../../contracts/versions/v1');
mkdirSync(contracts, { recursive: true });
writeFileSync(
  join(contracts, 'users.contract.ts'),
  readFileSync(new URL('./fixtures/users-contract.ts.template', import.meta.url)),
);
const queryPage = spawnSync('deno', [
  'run',
  '-A',
  '--frozen',
  'packages/cli/bin/netscript-dev.ts',
  'ui:add',
  'page',
  'query-fixture',
  '--island',
  '--no-nav',
  '--force',
  '--project-root',
  app,
], { cwd: repository, stdio: 'inherit' });
if (queryPage.status !== 0) throw new Error('Cannot scaffold the generated query page fixture');
writeFileSync(
  join(app, 'browser-fixtures/test-query-result.tsx'),
  readFileSync(new URL('./fixtures/query-result.tsx.template', import.meta.url)),
);

const resourceFixture = spawnSync('deno', [
  'run',
  '-A',
  '--frozen',
  '--config',
  'deno.json',
  'tools/fresh-ui-browser/render-resource-fixture.ts',
  app,
], { cwd: repository, stdio: 'inherit' });
if (resourceFixture.status !== 0) {
  throw new Error('Cannot render the canonical resource island fixture');
}

// Playwright imports these modules by URL. Give the dependency scanner the same lazy
// entry points so it can bundle CommonJS dependencies before the first navigation.
const client = join(app, 'client.ts');
const entries = `
export const browserFixtures = {
  codeBlock: () => import('./browser-fixtures/test-code-block.ts'),
  query: () => import('./browser-fixtures/test-query-result.tsx'),
  resource: () => import('./browser-fixtures/test-resource-query.tsx'),
};
`;
if (!readFileSync(client, 'utf8').includes(entries)) appendFileSync(client, entries);

// ui:add changes the consumer imports. Install the completed workspace before frozen dev startup.
const install = spawnSync('deno', ['install'], { cwd: join(app, '../..'), stdio: 'inherit' });
if (install.status !== 0) throw new Error('Cannot install the generated gallery workspace');
