import { balancedEnd } from '../variant-lexical.ts';
import { bindingOffsets, type ImportDeclaration, type ModuleEdits } from './module-edits.ts';

const LEGACY_PLUGIN = '@fresh/plugin-vite';
const NETSCRIPT_VITE = '@netscript/fresh/vite';
const FACTORY = 'createNetScriptVitePlugin';
/** Options with the same meaning in the Fresh 2 plugin and the NetScript plugin. */
const SHARED_OPTIONS = new Set(['islandSpecifiers', 'ignore']);
/** Generated resource layouts and route contracts are imported companions, not pages. */
const COMPANIONS = '/\\.(layout|route)\\.[jt]sx?$/';

/** The Vite configuration names Fresh 2 projects use. */
export const VITE_CONFIG: RegExp = /^vite\.config\.[cm]?[jt]s$/;

/** Replace the Fresh 2 Vite plugin, keeping every other plugin and option in place. */
export function rewriteViteConfig(edits: ModuleEdits): void {
  const { source, code } = edits.scan;
  const legacyOutput = source.search(/(?<![\w$])_fresh(?![\w$])/);
  if (legacyOutput >= 0) {
    edits.report(legacyOutput, 'Fresh 3 writes .output/ instead of _fresh/; update this path.');
  }
  const declaration = edits.imports.find((item) => item.module === LEGACY_PLUGIN);
  if (!declaration) return;
  const binding = declaration.names.find((item) => item.name === 'fresh');
  const uses = binding
    ? bindingOffsets(code, binding.local).filter((at) => at > declaration.end)
    : [];
  const open = uses.length === 1 ? callOpen(code, uses[0] + binding!.local.length) : -1;
  if (!binding || declaration.names.length !== 1 || open < 0) {
    edits.report(
      uses[0] ?? declaration.start,
      `replace ${LEGACY_PLUGIN} with one ${FACTORY}({ islandSpecifiers: [...] }) call from '${NETSCRIPT_VITE}'.`,
    );
    return;
  }
  const options = readOptions(edits, open);
  if (!options) return;
  for (const [name, option] of options) {
    if (!SHARED_OPTIONS.has(name)) {
      edits.report(
        option.start,
        `the Fresh 2 '${name}' option has no ${FACTORY} equivalent; remove it or move it to app code.`,
      );
    }
  }
  const ignore = options.get('ignore')?.value;
  const entries = [
    `islandSpecifiers: ${options.get('islandSpecifiers')?.value ?? '[]'}`,
    // Without serverDir, Nitro cannot mount an unrelated directory that Fresh 2 ignored.
    'unifiedRuntime: {}',
    `ignore: [${COMPANIONS}${ignore ? `, ...(${ignore})` : ''}]`,
  ];
  const close = balancedEnd(code, open);
  const existing = edits.imports.find((item) => item.module === NETSCRIPT_VITE);
  const factory = existing?.names.find((item) => item.name === FACTORY)?.local;
  edits.removeImport(declaration, binding);
  if (factory) mergeIntoFactory(edits, uses[0], close, factory, entries);
  else {
    edits.addImport(declaration, NETSCRIPT_VITE, { name: FACTORY, local: FACTORY, type: false });
    edits.replace(uses[0], close, `${FACTORY}({ ${entries.join(', ')} })`);
  }
  moveClientAssets(edits, declaration);
}

function callOpen(code: string, at: number): number {
  const call = /^\s*\(/.exec(code.slice(at, at + 64));
  return call ? at + call[0].length - 1 : -1;
}

/** Remove the standalone element and add its options to the existing NetScript plugin call. */
function mergeIntoFactory(
  edits: ModuleEdits,
  start: number,
  close: number,
  factory: string,
  entries: readonly string[],
): void {
  const { source, code } = edits.scan;
  const calls = bindingOffsets(code, factory).filter((at) =>
    callOpen(code, at + factory.length) > 0
  );
  const open = calls.length === 1 ? callOpen(code, calls[0] + factory.length) : -1;
  const object = open < 0 ? null : /^\(\s*\{/.exec(code.slice(open));
  const element = /[[,]\s*$/.test(code.slice(0, start)) && /^\s*[,\]]/.test(code.slice(close));
  const target = object ? readOptions(edits, open) : undefined;
  const taken = ['islandSpecifiers', 'unifiedRuntime', 'ignore'].find((name) => target?.has(name));
  if (!object || !element || !target || taken) {
    edits.report(
      start,
      `move the fresh() options into the ${factory}() call${
        taken ? `; it already sets '${taken}'` : ''
      }, then remove ${LEGACY_PLUGIN}.`,
    );
    return;
  }
  const comma = /^\s*,[ \t]*(?:\r?\n)?/.exec(source.slice(close));
  let from = start;
  if (comma) { while (/[ \t]/.test(source[from - 1])) from--; }
  else from = code.slice(0, start).search(/,?\s*$/);
  edits.replace(from, close + (comma?.[0].length ?? 0), '');
  const at = open + object[0].length;
  const separator = target.size || code.slice(at).trimStart()[0] !== '}' ? ',' : '';
  edits.replace(at, at, `\n${entries.join(',\n')}${separator}`);
}

/** Hashed client chunks belong under assets/, where the Nitro host marks them immutable. */
function moveClientAssets(edits: ModuleEdits, declaration: ImportDeclaration): void {
  const { source, code } = edits.scan;
  for (const match of source.matchAll(/(['"`])\[name\]-\[hash\]\.m?js\1/g)) {
    if (match.index < declaration.start || code[match.index + 1] !== ' ') continue;
    if (/(?:entry|chunk)FileNames\s*:\s*$/.test(code.slice(0, match.index))) {
      edits.replace(match.index + 1, match.index + 1, 'assets/');
    }
  }
}

interface Option {
  readonly start: number;
  readonly value: string;
}

/** Read literal object options at `(`. Spreads and computed options need a manual merge. */
function readOptions(edits: ModuleEdits, open: number): Map<string, Option> | undefined {
  const { source, code } = edits.scan;
  const end = balancedEnd(code, open) - 1;
  const options = new Map<string, Option>();
  if (!code.slice(open + 1, end).trim()) return options;
  const brace = open + 1 + /^\s*/.exec(code.slice(open + 1, end))![0].length;
  const literal = code[brace] === '{' &&
    /^[\s,]*$/.test(code.slice(balancedEnd(code, brace), end));
  let i = brace + 1;
  const last = literal ? balancedEnd(code, brace) - 1 : 0;
  while (literal && i < last) {
    const gap = /^[\s,]+/.exec(code.slice(i, last));
    if (gap) {
      i += gap[0].length;
      continue;
    }
    const key = /^([\w$]+)\s*(:|(?=[,\s]*$|\s*,))/.exec(code.slice(i, last));
    if (!key) break;
    const start = i;
    i += key[0].length;
    const from = i;
    while (i < last && code[i] !== ',') {
      i = '{(['.includes(code[i]) ? balancedEnd(code, i) : i + 1;
    }
    options.set(key[1], {
      start,
      value: key[2] === ':' ? source.slice(from, i).trim() : key[1],
    });
  }
  if (literal && i >= last) return options;
  edits.report(open, 'plugin options are not a plain object literal; migrate this call manually.');
  return undefined;
}
