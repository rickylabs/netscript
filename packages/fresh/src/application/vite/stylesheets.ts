import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parse } from '@std/jsonc';
import type { Plugin } from 'vite';

const SHEET_MODULE = /\.sheet\.ts$/;
const JSR_MODULE = /\/\.fresh\/jsr\/[^/]+\/(?:.*\/)?(@netscript\/.+)$/;
// A path, because the development server answers a link to an id with `\0` with HTML.
const STYLESHEET_PREFIX = '/__netscript/sheets/';
// Comments, one template literal without an open end, and its export. Nothing else may follow.
const GENERATED_MODULE =
  /^\s*(?:\/\/.*\s+)*const (\w+)(?:: string)? = `((?:[^`\\$]+|\\[\\`$]|\$(?!\{))*)`;\s*export default \1;\s*$/;

/** Drop the prefix of a virtual module and the query of a request. */
function modulePath(id: string): string {
  return id.replace(/^\0/, '').split('?', 1)[0];
}

/**
 * Read the CSS of a generated `.sheet.ts` module.
 *
 * The generator writes the stylesheet as one template literal and escapes `\`, a backtick and `$`.
 */
export function readStylesheetModule(code: string, id: string): string {
  const css = GENERATED_MODULE.exec(code)?.[2];
  if (css === undefined) {
    throw new Error(
      `Cannot read the stylesheet in ${id}. The module may only hold one template literal and ` +
        'its default export. Generate the module again, or install its package again.',
    );
  }
  return css.replace(/\\([\\`$])/g, '$1');
}

/** Read the name of a package. Deno allows comments in its manifest. */
async function packageName(folder: string): Promise<string | undefined> {
  for (const file of ['deno.json', 'deno.jsonc']) {
    const path = join(folder, file);
    const text = await readFile(path, 'utf8').catch(() => undefined);
    if (text === undefined) continue;
    try {
      const { name } = Object(parse(text));
      return typeof name === 'string' ? name : undefined;
    } catch (cause) {
      throw new Error(
        `Cannot read the package name in ${path}, because the file is not valid JSON. Correct the ` +
          'file and start Vite again.',
        { cause },
      );
    }
  }
  return undefined;
}

/** Name the stylesheet of a workspace module by its package, or return nothing for other packages. */
async function workspaceStylesheet(path: string): Promise<string | undefined> {
  for (let folder = dirname(path);; folder = dirname(folder)) {
    const name = await packageName(folder);
    if (name !== undefined) {
      return name.startsWith('@netscript/') ? name + path.slice(folder.length) : undefined;
    }
    if (folder === dirname(folder)) return undefined;
  }
}

/**
 * Turn the generated `.sheet.ts` modules of `@netscript/` packages into stylesheets.
 *
 * JSR packages cannot import CSS. Such a package therefore holds each stylesheet as a module, and
 * this plugin replaces the module with an import of real CSS. Vite then bundles and splits it like
 * the CSS of the app, and no CSS text stays in the script.
 */
export function stylesheetPlugin(): Plugin {
  const stylesheets = new Map<string, string>();
  const ids = new Map<string, Promise<string | undefined>>();

  function stylesheetId(path: string): Promise<string | undefined> {
    let id = ids.get(path);
    if (!id) {
      const installed = JSR_MODULE.exec(path)?.[1];
      const name = installed ? Promise.resolve(installed) : workspaceStylesheet(path);
      id = name.then((file) => file && STYLESHEET_PREFIX + file.replace(/\.sheet\.ts$/, '.css'));
      ids.set(path, id);
    }
    return id;
  }

  return {
    name: 'netscript:stylesheets',
    enforce: 'pre',
    resolveId(id) {
      // The runtime plugin would look for the path on disk, so claim it first.
      return id.startsWith(STYLESHEET_PREFIX) ? id : undefined;
    },
    load(id) {
      return id.startsWith(STYLESHEET_PREFIX) ? stylesheets.get(modulePath(id)) : undefined;
    },
    async transform(code, id) {
      const path = modulePath(id);
      if (!SHEET_MODULE.test(path)) return;
      const stylesheet = await stylesheetId(path);
      if (!stylesheet) return;
      stylesheets.set(stylesheet, readStylesheetModule(code, path));
      return { code: `import ${JSON.stringify(stylesheet)};\nexport default '';\n`, map: null };
    },
    async hotUpdate({ file, modules, read }) {
      const stylesheet = SHEET_MODULE.test(file) ? await ids.get(file) : undefined;
      if (!stylesheet) return;
      stylesheets.set(stylesheet, readStylesheetModule(await read(), file));
      const graph = this.environment.moduleGraph;
      const styles = [...graph.getModulesByFile(stylesheet) ?? []];
      for (const module of [...modules, ...styles]) graph.invalidateModule(module);
      // The server has no styles to replace. An update there would reload the page.
      return this.environment.name === 'client' ? styles : [];
    },
  };
}
