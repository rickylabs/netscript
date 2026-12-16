// Package the same scripts, styles and fixtures for a single-file review.
import {
  recoveryStudy,
  title as studyTitle,
} from '../../../docs/site/comparisons/enterprise-recovery.page.ts';

const [out, benchmark] = Deno.args;
if (!out) throw Error('Supply an output HTML path');
const base = new URL('../../../docs/presentation/', import.meta.url);
const read = (file: string) => Deno.readTextFileSync(new URL(file, base));
function data(file: string) {
  const mime = file.endsWith('.png') ? 'image/png' : 'font/woff2';
  return 'data:' + mime + ';base64,' +
    new Uint8Array(Deno.readFileSync(new URL(file, base))).toBase64();
}
function style(file: string) {
  return read(file).replace(
    /url\(([^)]+\.woff2)\)/g,
    (_, name) => 'url(' + data(new URL(name, new URL(file, base)).href) + ')',
  );
}
const html = read('index.html').replace(
  /<link rel="stylesheet" href="([^"]+)">/g,
  (_, file) => '<style>' + style(file) + '</style>',
)
  .replace(/<script defer src="([^"]+)"><\/script>/g, '')
  .replace(
    '</body>',
    () =>
      Array.from(
        read('index.html').matchAll(/<script defer src="([^"]+)"><\/script>/g),
        ([, file]) => {
          const script = read(file).replace(/<\/script/gi, '<\\/script');
          const content = file === 'brand/scenarios.js'
            ? script.replace(/assets\/[\w-]+\.png/g, data)
            : script;
          return '<script>' + content + '</script>';
        },
      ).join('\n') + '</body>',
  );
await Deno.writeTextFile(out, html);
if (benchmark) {
  const fonts = style('brand/style.css').match(/@font-face\s*\{[^}]+\}/g)?.join('\n') ?? '';
  const snapshot = JSON.stringify({
    ...JSON.parse(read('../site/comparisons/_pg18.json')),
    study: { title: studyTitle, content: recoveryStudy() },
  }).replaceAll('<', '\\u003c');
  const script = read('../site/assets/docs/pg18.js').replace(/<\/script/gi, '<\\/script');
  await Deno.writeTextFile(
    benchmark,
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NetScript benchmarks</title>
<style>
${fonts}
${style('../site/assets/docs/pg18.css')}
${style('brand/benchmark.css')}
body{margin:0}#ns-matrix{margin:0;padding:16px}
</style>
<main id="ns-matrix" aria-label="NetScript benchmarks"></main>
<script id="pg18-data" type="application/json">${snapshot}</script>
<script>${script}</script></html>`,
  );
}
