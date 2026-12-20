/** Render the page of the NetScript theme with the stylesheets that an installed app has. */
import { joinStyleSheet } from '../../packages/fresh-ui/src/registry/style-sheets.ts';
import { writeFixtureConfig } from './fixture-config.ts';

interface Item {
  readonly name: string;
  readonly type: string;
  readonly files?: readonly { readonly path: string; readonly target?: string }[];
  readonly meta?: { readonly netscriptStyleSheets?: Readonly<Record<string, string>> };
}

const root = new URL('../../', import.meta.url);
const read = (path: string): Promise<string> => Deno.readTextFile(new URL(path, root));
const registry = async (name: string): Promise<readonly Item[]> =>
  JSON.parse(await read(`packages/fresh-ui/${name}`)).items;
const items = await registry('registry.json');
const sheets = (await registry('registry.docs.json'))
  .find(({ name }) => name === 'style-netscript')!.meta!.netscriptStyleSheets!;

const css = [await read('packages/fresh-ui/registry/theme/presets/netscript.css')];
for (const item of items) {
  if (item.type === 'registry:theme') continue;
  for (const { path, target } of item.files ?? []) {
    if (!path.endsWith('.css') || !target || path.includes('/theme/')) continue;
    const shared = await read(path);
    css.push(sheets[item.name] ? joinStyleSheet(shared, await read(sheets[item.name])) : shared);
  }
}

const config = await writeFixtureConfig();
const page = await new Deno.Command(Deno.execPath(), {
  args: ['run', '--no-lock', '--config', config, '--allow-read', '--allow-env', 'theme-ssr.tsx'],
}).output();
if (!page.success) {
  await Deno.stderr.write(page.stderr);
  Deno.exit(page.code);
}

const font = (family: string, file: string, weight: string) =>
  `@font-face{font-family:'${family}';font-weight:${weight};src:url('/fonts/${file}') format('woff2')}`;
await Deno.writeTextFile(
  'test-results/theme.css',
  [
    font('Host Grotesk', 'host-grotesk-latin.woff2', '300 800'),
    font('Fragment Mono', 'fragment-mono-400-normal.woff2', '400'),
    // The base rules that Tailwind gives an app.
    '*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid}',
    'button,input,select,textarea{font:inherit;color:inherit}',
    ...css,
  ].join('\n').replace(/@import\s+[^;]+;/g, ''),
);
await Deno.writeFile('test-results/theme.html', page.stdout);
