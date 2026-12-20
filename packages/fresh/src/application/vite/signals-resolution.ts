import { fromFileUrl } from '@std/path';
import { normalizePath } from 'vite';

const ADAPTER = '@preact/signals';
const CORE = '@preact/signals-core';
const SIGNALS_IMPORT = /^(?:npm:\/?)?(@preact\/signals(?:-core)?)(?:@[^/]+)?(\/.*)?$/;

/** A Signals import with its version removed, so the application selects the installed copy. */
export interface SignalsImport {
  readonly name: typeof ADAPTER | typeof CORE;
  readonly specifier: string;
}

/** Recognize bare and npm: forms of the Preact adapter and its core package. */
export function parseSignalsImport(source: string): SignalsImport | undefined {
  const match = SIGNALS_IMPORT.exec(source);
  if (!match) return undefined;
  const name = match[1] === CORE ? CORE : ADAPTER;
  return { name, specifier: name + (match[2] ?? '') };
}

// Deno owns workspace scopes, catalogs and the lock. Eval resolves from the app
// directory without loading either package or adding a file to a watched tree.
async function installedSignals(appRoot: string): Promise<string | undefined> {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      'eval',
      '--frozen',
      '--cached-only',
      `console.log(JSON.stringify(${JSON.stringify([ADAPTER, CORE])}.map((id) => {
        try { return import.meta.resolve(id); } catch { return null; }
      })));`,
    ],
    cwd: appRoot,
  }).output();
  const decoder = new TextDecoder();
  if (code !== 0) {
    throw new Error('Cannot resolve Preact Signals from the app: ' + decoder.decode(stderr));
  }
  const urls: (string | null)[] = JSON.parse(decoder.decode(stdout));
  // A package that is declared but not installed keeps its npm: specifier.
  const url = urls.find((value) => value?.startsWith('file:'));
  return url ? normalizePath(fromFileUrl(url)) : undefined;
}

/**
 * Select the importer that Signals requests resolve from.
 *
 * Signal tracking is module state, so a plugin with its own installed core cannot observe the
 * host's signals. The app's adapter selects the core for every importer. An app without an
 * adapter selects its own core, and one with neither keeps the original importer.
 */
export function createSignalsImporter(
  appRoot: string,
  locate: (appRoot: string) => Promise<string | undefined> = installedSignals,
): (signals: SignalsImport, importer?: string) => Promise<string | undefined> {
  let installed: Promise<string | undefined> | undefined;
  return async ({ name }, importer) => {
    // The runtime resolver asks again from inside the selected package.
    if (importer && normalizePath(importer).includes(`/${name}/`)) return importer;
    installed ??= locate(appRoot);
    return await installed ?? importer;
  };
}
