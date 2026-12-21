// Run from the repository root with:
// deno run --no-config --no-lock -A tools/docs-site/tour/build-editor.mjs
// Resolve TypeScript Quick Info at build time. No compiler or player runs on the page.
import { excerpts, inventory } from './catalog.mjs';
import ts from 'npm:typescript@5.9.3';
import { transformSync } from 'npm:esbuild@0.27.7';
import { dirname, join, relative } from 'node:path';
import { compileSnippets } from './language-service.js';
import { createRequire } from 'node:module';

const here = dirname(new URL(import.meta.url).pathname);
const read = (file) => Deno.readTextFileSync(file);
const context = join(here, 'context.ts');
const info = new Deno.Command(Deno.execPath(), {
  args: ['info', '--frozen', '--json', context],
  stderr: 'inherit',
}).outputSync();
if (!info.success) throw Error('Cannot resolve the example workspace');
const graph = JSON.parse(new TextDecoder().decode(info.stdout));
const lib = dirname(createRequire(import.meta.url).resolve('typescript'));
const files = {}, imports = {}, licenses = {};
const names = new Map();
const modules = new Map(graph.modules.map((m) => [m.specifier, m]));
const npm = new Map(Object.values(graph.npmPackages).map((p) => [p.name, p.localPath]));
function add(name, text) {
  if (text.includes(Deno.cwd())) throw Error('Unexpected local path in declarations');
  files[name] = text;
}
function addLicense(pkg, root) {
  if (licenses[pkg]) return;
  const entry = [...Deno.readDirSync(root)].find((x) => /^licen[cs]e(\.txt|\.md)?$/i.test(x.name));
  if (!entry) throw Error('Missing notice: ' + pkg);
  licenses[pkg] = read(join(root, entry.name));
}
function external(key) {
  const pkg = key.match(/^(@[^/]+\/)?[^/]+/)?.[0];
  // Resolve the declarations used by the examples, including UI types.
  if (
    !pkg ||
    !/^(preact|zod|@standard-schema\/spec|@standard-server\/(core|shared)|@orpc\/(shared|client|server|contract|tanstack-query))$/
      .test(pkg)
  ) return;
  const root = npm.get(pkg);
  if (!root) return;
  const manifest = JSON.parse(read(join(root, 'package.json')));
  const exp = manifest.exports?.['.' + key.slice(pkg.length)];
  const file = pkg === 'zod' ? 'index.d.ts' : exp?.import?.types ?? exp?.types ?? manifest.types;
  if (!file || typeof file !== 'string') return;
  addLicense(pkg, root);
  return npmFile(root, pkg, join(root, file));
}
function npmFile(root, pkg, file) {
  if (names.has(file)) return names.get(file);
  if (!file.startsWith(root + '/') || !ts.sys.fileExists(file)) return;
  const name = '/external/' + pkg + '/' + relative(root, file);
  names.set(file, name);
  const src = read(file);
  add(name, src);
  const deps = imports[name] = {};
  for (const { fileName: key } of ts.preProcessFile(src).importedFiles) {
    if (key.startsWith('.')) {
      const base = join(dirname(file), key.replace(/\.([mc]?)js$/, '.d.$1ts'));
      deps[key] = npmFile(root, pkg, base) ?? npmFile(root, pkg, base + '.d.ts');
    } else deps[key] = external(key);
  }
  return name;
}
function visit(url) {
  if (names.has(url)) return names.get(url);
  const mod = modules.get(url);
  if (!mod?.local || !url.startsWith('file:')) return;
  const root = mod.local === context;
  const name = root
    ? '/example.tsx'
    : '/' + relative(Deno.cwd(), mod.local).replace(/\.tsx?$/, '.d.ts');
  if (!root && !name.startsWith('/packages/')) return;
  names.set(url, name);
  const src = read(mod.local);
  if (!root) {
    add(
      name,
      ts.transpileDeclaration(src, {
        fileName: mod.local,
        compilerOptions: {
          target: ts.ScriptTarget.ESNext,
          module: ts.ModuleKind.ESNext,
          removeComments: false,
          jsx: ts.JsxEmit.Preserve,
        },
      }).outputText,
    );
  }
  const deps = imports[name] = {};
  for (const dep of mod.dependencies ?? []) {
    const spec = dep.type?.specifier ?? dep.code?.specifier;
    if (!root && !files[name].includes(dep.specifier)) continue;
    deps[dep.specifier] = visit(graph.redirects[spec] ?? spec) ?? external(dep.specifier);
  }
  return name;
}
visit(graph.roots[0]);
addLicense('TypeScript', dirname(lib));
licenses.TypeScript += read(join(dirname(lib), 'ThirdPartyNoticeText.txt'));
for (const entry of Deno.readDirSync(lib)) {
  if (
    /^lib\.(es(5|20(1[5-9]|2[0-3]))[^.]*|decorators|dom)(\.[\w.]+)?\.d\.ts$/.test(entry.name) &&
    !entry.name.includes('.full.')
  ) {
    add(
      '/' + entry.name,
      read(join(lib, entry.name)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''),
    );
  }
}
// Deno resolves the workspace aliases and removes unused server code.
// A second pass elides unused named imports left by the service barrel. Fail
// the build if any runtime dependency on a Node built-in survives this pass.
const examples = new Deno.Command(Deno.execPath(), {
  args: ['bundle', '--frozen', '--platform', 'browser', join(here, 'examples.ts')],
}).outputSync();
if (!examples.success) throw Error(new TextDecoder().decode(examples.stderr));
const bundle = new TextDecoder().decode(examples.stdout);
if (!bundle.includes('orderExamples')) throw Error('Missing example entry');
for (const [, pkg] of bundle.matchAll(/^\/\/ .*?registry\.npmjs\.org\/((?:@[^/]+\/)?[^/]+)\//gm)) {
  addLicense(pkg, npm.get(pkg));
}
const browser =
  transformSync(bundle, { loader: 'ts', format: 'iife', minify: true, target: 'es2022' }).code;
// Check quoted module specifiers. The OpenAPI router also uses an object key named node.
if (/['"`]node:/.test(browser) || browser.includes(Deno.cwd())) {
  throw Error('Non-browser dependency in example');
}
function publish(path, source) {
  if (Deno.args.includes('--check')) {
    if (read(path) !== source) throw Error('Regenerate ' + path);
    return;
  }
  Deno.writeTextFileSync(path, source);
}
const dest = 'docs/presentation/tour/';
const source = read(dest + 'index.html');
const config = { files, imports, context: read(context) };
const snippets = compileSnippets(ts, config, source);
const samples = Object.fromEntries(
  Array.from(
    source.matchAll(/<pre[^>]+aria-label="(.+?)">([\s\S]*?)<\/pre>/g),
    ([, name, value]) => [
      name,
      value.replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll(
        '&amp;',
        '&',
      ),
    ],
  ),
);
const http = samples['http.ts'];
if (!http.includes('const order =')) throw Error('Missing order call');
samples['module.ts'] = samples['local.ts'] + '\n\n' + http.slice(http.indexOf('const order ='));
samples['review.ts'] = read(join(here, 'review.ts'));
const example = (name, s) =>
  '<div data-file="' + name + '"><pre>' +
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</pre></div>';
const extra = compileSnippets(
  ts,
  config,
  example('contract.ts', samples['contract.ts']) + example('local.ts', samples['module.ts']) +
    example('review.ts', samples['review.ts']),
);
const supplement = { 'module.ts': extra['local.ts'], 'review.ts': extra['review.ts'] };
const labs = excerpts(read(join(here, 'experiments.ts')));
Object.assign(samples, labs);
Object.assign(
  supplement,
  compileSnippets(
    ts,
    config,
    example('contract.ts', samples['contract.ts']) + example('tool.ts', samples['tool.ts']) +
      Object.entries(labs).map(([k, s]) => example(k, s)).join(''),
  ),
);
for (const [name, info] of Object.entries({ ...snippets, ...supplement })) {
  if (samples[name]?.length !== info.length) throw Error('Source mismatch for ' + name);
}
const brand = 'docs/presentation/brand/';
const data = {
  plans: JSON.parse(read(brand + 'scaffold.json')),
  catalog: inventory(read),
  logo: read(brand + 'netscript-carbon.svg'),
  signature: read(brand + 'netscript-carbon-signature.svg'),
  spans: JSON.parse(read(brand + 'spans.json')),
  openapi: JSON.parse(read(dest + 'orders.openapi.json')),
  files: samples,
  supplement,
};
const brandData = JSON.stringify(data);
if (brandData.includes(Deno.cwd())) throw Error('Local path in additional examples');
publish(
  brand + 'samples.js',
  '// Generated by build-editor.mjs\nglobalThis.presentationSamples=' + brandData + ';\n',
);
const payload = JSON.stringify(snippets);
if (payload.includes(Deno.cwd())) throw Error('Local path in symbol details');
publish(
  dest + 'editor-data.js',
  '// Generated with TypeScript Quick Info. See tools/docs-site/tour/build-editor.mjs.\nglobalThis.tourSymbols=' +
    payload + ';\n',
);
publish(
  dest + 'examples.js',
  '// Generated by tools/docs-site/tour/build-editor.mjs. See editor-notices.txt.\n' + browser,
);
publish(
  dest + 'editor-notices.txt',
  Object.entries(licenses).map(([name, t]) => name + '\n' + t).join('\n\n')
    .replace(/[ \t\r]+$/gm, '').trimEnd() + '\n',
);
console.log(Object.keys(snippets).length, 'read-only samples,', payload.length, 'characters');
