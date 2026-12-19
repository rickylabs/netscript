// Builds the self-contained pages. Usage: node tools/build.mjs [jobs workflow stream]
// Needs esbuild; set ESBUILD to its package folder if it is not installed next to this file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const root = new URL('..', import.meta.url).pathname;
const { build, transform } = createRequire(import.meta.url)(process.env.ESBUILD ?? 'esbuild');
const want = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const names = (want.length ? want : ['jobs', 'workflow', 'stream']).filter((n) =>
  existsSync(`${root}src/${n}.main.ts`)
);
const { css, html } = await import(root + 'src/page.ts');
const FONTS = process.env.FONTS ?? root + '../../../assets/fonts/';
const font = (file, family, weight) =>
  `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${
    readFileSync(FONTS + file).toString('base64')
  })format("woff2")}`;
const fonts = font('host-grotesk-latin.woff2', 'Host Grotesk', '300 800') +
  font('fragment-mono-400-normal.woff2', 'Fragment Mono', '400');

const js = async (entry) =>
  (await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    legalComments: 'none',
    mangleProps: /^_/,
  })).outputFiles[0].text.trim();

/** Dark applies when the system asks for it, or when the page says so. */
function themed(src) {
  const rules = src.split(/(?<=\})/);
  const out = [], dark = [];
  for (const r of rules) {
    if (!r.trimStart().startsWith('DARK')) {
      out.push(r);
      continue;
    }
    out.push(r.replace('DARK', ':root[data-theme=dark] .sim'));
    dark.push(r.replace('DARK', ':root:not([data-theme=light]) .sim'));
  }
  return out.join('') + `@media(prefers-color-scheme:dark){${dark.join('')}}`;
}
const min = async (s) =>
  (await transform(s, { loader: 'css', minify: true, target: 'chrome120' })).code;
const sheet = readFileSync(root + 'src/sim.css', 'utf8');
const size = (s) => `${gzipSync(s, { level: 9 }).length} gz, ${brotliCompressSync(s).length} br`;
const doc = (title, style, body, script) =>
  `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>${fonts}${style}</style>
${body}
<script>${script}</script>
</html>
`;

const pages = {};
for (const n of names) {
  const { page } = await import(`${root}src/${n}.page.ts`);
  const file = `${root}src/${n}.shots.json`;
  const shots = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
  const script = await js(`${root}src/${n}.main.ts`);
  const style = await min(themed(sheet) + css(page));
  const body = html(page, shots);
  pages[n] = { body, style: css(page) };
  const out = doc(
    page.title,
    style + 'body{margin:0;padding:10px 6px 10px 2px;background:none}',
    body,
    script,
  );
  writeFileSync(`${root}${n}.embed.html`, out);
  console.log(
    `${n}: script ${script.length} raw, ${size(script)}; style ${size(style)}; html ${
      size(body)
    }; file ${out.length}`,
  );
}
if (!want.length && existsSync(root + 'src/index.page.ts')) {
  const { index, indexCss } = await import(root + 'src/index.page.ts');
  const script = await js(root + 'src/index.main.ts');
  const style = await min(themed(sheet) + names.map((n) => pages[n].style).join('') + indexCss);
  const out = doc(
    'NetScript jobs, workflows and streams',
    style,
    index(Object.fromEntries(names.map((n) => [n, pages[n].body]))),
    script,
  );
  writeFileSync(root + 'index.html', out);
  console.log(`index: script ${script.length} raw, ${size(script)}; file ${out.length}`);
}
