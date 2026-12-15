// Package the same scripts, styles and fixtures for a single-file review.
const [out] = Deno.args;
if (!out) throw Error('Supply an output HTML path');
const base = new URL('../../../docs/presentation/', import.meta.url);
const read = (file: string) => Deno.readTextFileSync(new URL(file, base));
function data(file: string) {
  const mime = file.endsWith('.png') ? 'image/png' : 'font/woff2';
  return 'data:' + mime + ';base64,' +
    new Uint8Array(Deno.readFileSync(new URL(file, base))).toBase64();
}
const html = read('index.html').replace(
  /<link rel="stylesheet" href="([^"]+)">/g,
  (_, file) =>
    '<style>' +
    read(file).replace(
      /url\(([^)]+\.woff2)\)/g,
      (_, name) => 'url(' + data(new URL(name, new URL(file, base)).href) + ')',
    ) + '</style>',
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
