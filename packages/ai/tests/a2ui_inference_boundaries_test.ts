/** What the A2UI modules may import. */

import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join, relative } from '@std/path';

const ROOT = fromFileUrl(new URL('../src/a2ui/', import.meta.url));
const IMPORT_RE = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** Reads the imports of a module. Comments are dropped, because examples import published names. */
async function importsOf(path: string): Promise<readonly string[]> {
  const source = (await Deno.readTextFile(path)).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  return [...source.matchAll(IMPORT_RE)].map(([, specifier]) => specifier!);
}

async function modulesIn(directory: string): Promise<readonly string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(join(ROOT, directory))) {
    const path = join(directory, entry.name);
    if (entry.isDirectory) files.push(...await modulesIn(path));
    else if (entry.name.endsWith('.ts')) files.push(join(ROOT, path));
  }
  assert(files.length > 0);
  return files;
}

Deno.test('the entries import nothing from outside the package and use no Deno API', async () => {
  for (const directory of ['inference', 'express', 'decision', 'elemental', 'agent']) {
    for (const path of await modulesIn(directory)) {
      const external = (await importsOf(path)).filter((specifier) => !specifier.startsWith('.'));
      assertEquals(external, [], relative(ROOT, path));
      const code = (await Deno.readTextFile(path)).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      assertEquals(/\bDeno\.|\bprocess\.|['"]node:/.test(code), false, relative(ROOT, path));
    }
  }
});

Deno.test('the port knows no format', async () => {
  for (const path of await modulesIn('inference')) {
    for (const specifier of await importsOf(path)) {
      const target = relative(ROOT, join(dirname(path), specifier));
      assertEquals(/^(?:express|decision|elemental|macros|agent)\//.test(target), false, target);
    }
  }
});

Deno.test('the agent entry loads no format, no router and no macro engine', async () => {
  for (const path of await modulesIn('agent')) {
    const source = (await Deno.readTextFile(path)).replace(/\/\*[\s\S]*?\*\//g, '');
    const loaded = [...source.matchAll(/^import (?!type )[\s\S]*?from '([^']+)'/gm)]
      .map(([, specifier]) => relative(ROOT, join(dirname(path), specifier!)));
    for (const target of loaded) {
      assert(
        /^(?:agent|application|inference)\//.test(target),
        `${relative(ROOT, path)}: ${target}`,
      );
    }
  }
});

Deno.test('nothing depends on the experimental format', async () => {
  for (const path of await modulesIn('.')) {
    const from = relative(ROOT, path);
    if (from.startsWith('elemental/')) continue;
    for (const specifier of await importsOf(path)) {
      assertEquals(specifier.includes('elemental/'), false, from);
    }
  }
});
