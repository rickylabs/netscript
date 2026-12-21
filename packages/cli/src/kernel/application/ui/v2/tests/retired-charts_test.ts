import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { MemoryFileSystemAdapter } from '../../../../adapters/scaffold/memory-fs.ts';
import { uiContentHash } from '../../../../domain/ui/ui-lock.ts';
import { readUiConfig, readUiLock, writeUiMetadata } from '../config-lock.ts';
import { installUiRegistry } from '../install-registry.ts';
import { updateUiRegistry } from '../registry-lifecycle.ts';

Deno.test('adding a retired chart names its package replacement and migration', async () => {
  const fs = new MemoryFileSystemAdapter();
  for (
    const [name, replacement] of [
      ['chart', 'OverTime'],
      ['chart-block', 'Ranking'],
      ['@netscript/fresh-ui/donut', 'Share'],
    ]
  ) {
    const error = await assertRejects(
      () => installUiRegistry({ root: '/app', names: [name] }, { fs }),
      Error,
      replacement,
    );
    assertStringIncludes(error.message, '@netscript/charts/');
    assertStringIncludes(error.message, 'ui:migrate charts');
  }
});

Deno.test('a bulk update and a style change leave the old chart module, styles and lock record in place', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/app';
  await installUiRegistry({ root, names: ['card'] }, { fs });
  const lock = await readUiLock(root, fs);
  assert(lock);
  const target = 'components/ui/chart-block.tsx';
  const css = 'assets/ui/chart-block.css';
  const content = 'export const ChartBlock = () => <div>Local chart</div>;\n';
  const sheet = '.ns-chart { display: grid }\n';
  const cssImport = "@import './ui/chart-block.css';";
  lock.items['chart-block'] = {
    source: 'builtin:chart-block',
    sourceHash: await uiContentHash(content),
    type: 'registry:ui',
    requested: true,
    registryDependencies: [],
    cssImports: [cssImport],
    files: [
      { target, content, hash: await uiContentHash(content), managed: false },
      { target: css, content: sheet, hash: await uiContentHash(sheet), managed: false },
    ],
  };
  const config = await readUiConfig(root, fs);
  await writeUiMetadata(root, config, lock, fs);
  await fs.writeFile(root + '/' + target, content);
  await fs.writeFile(root + '/' + css, sheet);
  await updateUiRegistry(root, [], { fs });
  await installUiRegistry({ root, names: ['style-tactile'] }, { fs });
  assertEquals(await fs.readFile(root + '/' + target), content);
  assertEquals(await fs.readFile(root + '/' + css), sheet);
  assertEquals((await readUiLock(root, fs))!.items['chart-block'], lock.items['chart-block']);
  assertStringIncludes(await fs.readFile(root + '/assets/styles.css'), cssImport);
});
