// node build.mjs : writes index.html, one file with the data, the styles and the script
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { DARK, LIGHT, TYPE, vars } from './src/svg.js';
import { page } from './src/page.mjs';

const here = new URL('.', import.meta.url);
const read = (file) => readFileSync(new URL(file, here), 'utf8');
const FONTS = '../../../assets/fonts/';

// The modules are joined by hand. The docs build will bundle them.
const strip = (file) =>
  read(`src/${file}`)
    .replace(/^import [\s\S]*?;$/gm, '')
    .replace(/^export (const|function|class)/gm, '$1')
    .replace(/^\s*\/\/.*$/gm, '');
const exportsOf = (file) =>
  [...read(`src/${file}`).matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);

const script = [
  strip('core.js'),
  strip('svg.js'),
  `const F = (() => {${strip('figs.js')}\nreturn {${exportsOf('figs.js').join(',')}}})();`,
  `const SAY = (() => { const { NX, NS, full, duelOf, ord, CPU, COST, MEAS, warmOf } = F; ${
    strip('say.js')
  } return SAY; })();`,
  `const mount = (() => { ${strip('live.js')} return mount; })();`,
  strip('boot.js'),
].join('\n');
const data = JSON.stringify(JSON.parse(read('data.json')));
const face = (name, file, weight = '') =>
  `@font-face{font-family:"${name}";src:url(${FONTS}${file}) format("woff2")${weight}}`;
const styles = [
  face('Host Grotesk', 'host-grotesk-latin.woff2', ';font-weight:300 800'),
  face('Fragment Mono', 'fragment-mono-400-normal.woff2'),
  ':root{--fs:"Host Grotesk",sans-serif;--fm:"Fragment Mono",monospace}',
  `:root,.light{${vars(LIGHT)}}.dark,.slate{${vars(DARK)}}`,
  TYPE,
  read('src/page.css'),
  '.c6{grid-column:span 6}@media(max-width:560px){.c6{grid-column:span 12}}',
].join('\n');

writeFileSync(
  new URL('index.html', here),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NetScript benchmarks</title>
<style>
${styles}
</style>
</head>
<body class="page">
${page}
<script type="module">
const DATA = ${data};
${script}
</script>
</body>
</html>
`,
);
const kb = (text) => `${(gzipSync(text).length / 1024).toFixed(1)} KB gzip`;
console.log(`script ${kb(script)}, data ${kb(data)}`);
