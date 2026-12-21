import { assertEquals, assertRejects } from '@std/assert';
import { THEME_JSON_LIMIT } from '@netscript/fresh-ui/theme';
import { MemoryFileSystemAdapter } from '../../../../../kernel/adapters/scaffold/memory-fs.ts';
import { createUiPresetCommand } from './ui-preset-command.ts';

const PAGE = 'https://rickylabs.github.io/netscript/create/?preset=';

async function run(...args: string[]): Promise<{ lines: string[]; warnings: string[] }> {
  const fs = new MemoryFileSystemAdapter();
  for (
    const [path, content] of [
      ['deno.json', {}],
      ['theme.json', { version: 2, theme: 'bloom', settings: { primary: '#0f7a5a' } }],
      ['tokens.config.json', { version: 1, preset: 'studio-cloud' }],
      ['components.json', {
        iconLibrary: 'sharp',
        settings: { primary: '#0f7a5a', radius: 'soft', font: 'Inter' },
      }],
      ['assets/theme-preset.json', { id: 'studio-cloud' }],
    ] as const
  ) await fs.writeFile(`/app/${path}`, JSON.stringify(content));
  await fs.writeFile('/app/large.json', ' '.repeat(THEME_JSON_LIMIT) + '{}');
  await fs.createDir('/app/routes');
  await fs.writeFile(
    '/app/assets/tokens.css',
    ':root {}\n/* netscript:brand-theme:start */\n:root {}\n/* netscript:brand-theme:end */\n',
  );
  const lines: string[] = [];
  const warnings: string[] = [];
  await createUiPresetCommand({
    installDependencies: { fs },
    resolveUiAppRoot: () => Promise.resolve('/app'),
    print: (line) => lines.push(line),
    warn: (line) => warnings.push(line),
  }).throwErrors().parse(args);
  return { lines, warnings };
}

Deno.test('ui:preset read prints the code alone and reports what a code cannot hold', async () => {
  const code = 'ns2_studio-cloud.primary-0f7a5a.corners-large.icons-sharp';
  const notes = ['A code cannot hold a custom font stack: Inter.'];
  assertEquals(await run('read'), { lines: [code], warnings: notes });
  const { lines, warnings } = await run('read', '--json');
  assertEquals(JSON.parse(lines[0]), { code, notes });
  assertEquals(warnings, []);
});

Deno.test('ui:preset decode and url accept a code, a link and a theme id', async () => {
  const code = 'ns2_bloom.primary-ffd400.icons-sharp';
  const choice = {
    version: 2,
    theme: 'bloom',
    settings: { primary: '#ffd400', icons: 'sharp' },
  };
  for (const input of [code, 'ns2_bloom.icons-sharp.primary-ffd400', PAGE + code]) {
    assertEquals(JSON.parse((await run('decode', input)).lines[0]), choice);
    assertEquals((await run('url', input)).lines, [PAGE + code]);
  }
  assertEquals(JSON.parse((await run('decode', 'bloom')).lines[0]), { version: 1, theme: 'bloom' });
  assertEquals((await run('url', code, '--theme', 'tonal', '--icon-library', 'lucide')).lines, [
    PAGE + 'ns2_tonal.primary-ffd400',
  ]);
  await assertRejects(
    () => run('url', code, '--style', 'style-utility'),
    Error,
    'A theme code cannot hold --style or --font.',
  );

  const fontCode =
    'ns2_studio-cloud.primary-0f7a5a.body-figtree.heading-newsreader.number-font-geist-mono';
  assertEquals(JSON.parse((await run('decode', fontCode)).lines[0]), {
    version: 2,
    theme: 'studio-cloud',
    settings: {
      primary: '#0f7a5a',
      body: 'figtree',
      heading: 'newsreader',
      'number-font': 'geist-mono',
    },
  });
  assertEquals(
    (await run(
      'url',
      'ns2_studio-cloud.number-font-geist-mono.heading-newsreader.body-figtree.primary-0f7a5a',
    )).lines,
    [PAGE + fontCode],
  );
});

Deno.test('ui:preset builds from every ID and edits an exported document without an app', async () => {
  const output = async (...args: string[]) => (await run(...args)).lines[0];
  const themes = JSON.parse(await output('list'));
  const schema = JSON.parse(await output('list', '--schema'));
  assertEquals(themes.map((doc: { theme: string }) => doc.theme), schema.properties.theme.enum);
  for (const doc of themes) assertEquals(JSON.parse(await output('build', doc.theme)), doc);
  const base = 'ns2_bloom.primary-0f7a5a';
  const json = await output('build', base, '--settings', '{"icons":"sharp"}');
  assertEquals(JSON.parse(json), {
    version: 2,
    theme: 'bloom',
    settings: { primary: '#0f7a5a', icons: 'sharp' },
  });
  const preview = await output('build', json, '--preview');
  assertEquals(new URL(preview).search, '');
  assertEquals(
    new URL(preview).hash,
    '#theme=' + encodeURIComponent(JSON.stringify(JSON.parse(json))),
  );
  assertEquals(await output('decode', preview), json);
  assertEquals(await output('build', preview, '--code'), base + '.icons-sharp');
  assertEquals(await output('build', '/app/theme.json', '--code'), base);
  await assertRejects(() => run('build', 'bloom', '--settings', '{'), Error, '--settings');
  await assertRejects(() => run('build', 'bloom', '--settings', '{"icons":4}'), Error, 'icons');
  await assertRejects(() => run('build', '/app/components.json'), Error, 'version');
});

Deno.test('ui:preset bounds local JSON and --settings before parsing', async () => {
  await assertRejects(() => run('build', '/app/large.json'), Error, '16 KiB');
  const padded = ' '.repeat(THEME_JSON_LIMIT) + '{}';
  await assertRejects(
    () => run('build', 'bloom', '--settings', padded),
    Error,
    'characters for --settings',
  );
});
