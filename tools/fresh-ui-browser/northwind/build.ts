/**
 * Build a portable Orders specimen with the same registry sources as the browser suite.
 * Run from tools/fresh-ui-browser. All outputs stay in test-results.
 */
import { pathToFileURL } from 'node:url';
import { writeFixtureConfig } from '../fixture-config.ts';

const root = new URL('../../../', import.meta.url);
const output = 'test-results/northwind';
const charts = Deno.args[0]
  ? pathToFileURL(Deno.realPathSync(Deno.args[0]) + '/')
  : new URL('packages/charts/', root);
const registry = new URL('packages/fresh-ui/registry/', root);
const fonts = new URL('docs/site/assets/fonts/themes/', root);
const read = (file: string, base: URL) => Deno.readTextFile(new URL(file, base));
await Deno.mkdir(output, { recursive: true });

const config = JSON.parse(await Deno.readTextFile(await writeFixtureConfig()));
config.imports['@netscript/charts'] = new URL('mod.ts', charts).href;
const configFile = output + '/deno.json';
await Deno.writeTextFile(configFile, JSON.stringify(config));
for (
  const args of [
    ['check', '--unstable-kv'],
    ['bundle', '--platform=browser', '--minify', '--output=' + output + '/orders.js'],
  ]
) {
  const result = await new Deno.Command(Deno.execPath(), {
    args: [...args, '--no-lock', '--config=' + configFile, 'northwind/main.tsx'],
    stdout: 'inherit',
    stderr: 'inherit',
  }).spawn().status;
  if (!result.success) Deno.exit(result.code);
}

// Deno's static bundle has no Vite CSS pipeline. Use the sheets shipped with the chart marks.
const sheets = await Promise.all(
  ['base', 'axis'].map(async (name) =>
    (await import(new URL('src/styles/' + name + '.sheet.ts', charts).href)).default as string
  ),
);
const components: string[] = [];
for await (const file of Deno.readDir(new URL('components/ui/', registry))) {
  if (file.name.endsWith('.css')) components.push('components/ui/' + file.name);
}
const css = (await Promise.all(
  [...components.sort(), 'styles/layouts.css'].map((file) => read(file, registry)),
)).join('\n');
const script = await Deno.readTextFile(output + '/orders.js');
const screen = (await Promise.all(
  ['screen.css', 'metrics.css', 'table.css', 'details.css', 'layout.css'].map((file) =>
    read(file, new URL('.', import.meta.url))
  ),
)).join('\n');

// Keep the downloadable pages usable offline, including their local typography and masks.
async function inlineAssets(css: string, base: URL) {
  const paths = new Set(Array.from(css.matchAll(/url\(([^)]+)\)/g), (match) => match[1]));
  for (const path of paths) {
    const type = path.endsWith('.svg') ? 'image/svg+xml' : 'font/woff2';
    const bytes = await Deno.readFile(new URL(path, base));
    css = css.replaceAll(
      'url(' + path + ')',
      'url(data:' + type + ';base64,' + bytes.toBase64() + ')',
    );
  }
  return css;
}
const layout = await inlineAssets(screen, new URL('.', import.meta.url));
for (const theme of ['cupertino', 'tonal']) {
  const preset = await read('theme/presets/' + theme + '.css', registry);
  const font = await inlineAssets(await read(theme + '.css', fonts), fonts);
  for (const scheme of ['light', 'dark']) {
    const html = `<!doctype html>
<html lang="en" data-theme="${theme}" data-scheme="${scheme}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Northwind orders · ${theme} · ${scheme}</title>
<style>${[font, preset, css, ...sheets].join('\n')}</style>
<style id="example-layout">${layout}</style></head>
<body><div id="preview"></div><script type="module">${
      script.replaceAll('</script', '<\\/script')
    }</script></body></html>`;
    await Deno.writeTextFile(output + '/' + theme + '-' + scheme + '.html', html);
  }
}
