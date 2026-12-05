/**
 * Registry composition-seam lint (#2668).
 *
 * Every relative import in a registry source must resolve to a file owned by a registry item.
 * An import of another layered item (registry metadata `layer: 2` or `3`) is a composition seam:
 * the importing item must declare it directly in `registryDependencies` and must not import a
 * higher layer. Foundation helpers without a layer (`cn`, `public-types`, `toast-support`) may
 * arrive through any declared path.
 *
 * Code imports come from Deno's module graph and resolve against registry source paths (the CLI
 * rewrites their depth for the app layout). Stylesheet `@import` rules are copied verbatim, so
 * they resolve against each file's install target.
 */
import { assert, assertEquals } from '@std/assert';
import {
  dirname as nativeDirname,
  fromFileUrl,
  join as nativeJoin,
  SEPARATOR,
  toFileUrl,
} from '@std/path';
import { dirname, join, normalize } from '@std/path/posix';
import { freshUiRegistryManifest } from '../../registry.manifest.ts';
import { freshUiRegistryJson } from '../../src/registry/fresh-ui-registry.ts';

interface SeamFile {
  readonly path: string;
  readonly target?: string;
}

interface SeamItem {
  readonly name: string;
  readonly registryDependencies?: readonly string[];
  readonly files?: readonly SeamFile[];
  readonly meta?: { readonly netscript?: { readonly layer?: number } };
}

interface SeamRegistry {
  readonly items: readonly SeamItem[];
}

/** One import that breaks the seam contract. */
interface SeamFinding {
  readonly kind: 'undeclared' | 'upward' | 'unreachable' | 'unresolved';
  readonly item: string;
  readonly file: string;
  readonly specifier: string;
  readonly owner?: string;
}

/** Declared cross-item import, reported for review and documentation. */
interface Seam {
  readonly item: string;
  readonly dependency: string;
}

// Native paths for filesystem reads; registry paths and specifiers stay POSIX.
const REPO_ROOT = fromFileUrl(new URL('../../../../', import.meta.url));
const CODE = /\.(?:ts|tsx|mts|js|jsx)(?:\.template)?$/;
const STYLE = /\.css(?:\.template)?$/;

/**
 * Module specifiers of each code file, read from Deno's own module graph (`deno info --json`).
 *
 * The sources are mirrored into a temporary directory at their registry-relative paths (a
 * `.template` suffix is dropped so the parser sees TypeScript), so the graph covers static,
 * type-only, re-export, side-effect, dynamic and template-literal imports exactly as Deno parses
 * them, with no hand-written lexer. Bare specifiers stay unresolved; nothing is fetched. A source
 * that does not parse fails the audit instead of being skipped.
 */
export async function moduleGraphSpecifiers(
  sources: ReadonlyMap<string, string>,
): Promise<Map<string, string[]>> {
  const root = await Deno.makeTempDir({ prefix: 'ns-registry-seams-' });
  try {
    const mirrored = new Map<string, string>();
    const entry: string[] = [];
    for (const [path, content] of sources) {
      const file = nativeJoin(root, ...path.replace(/\.template$/, '').split('/'));
      const href = toFileUrl(file).href;
      if (mirrored.has(href)) throw new Error(`Two registry sources mirror to ${path}`);
      await Deno.mkdir(nativeDirname(file), { recursive: true });
      await Deno.writeTextFile(file, content);
      mirrored.set(href, path);
      entry.push(`import ${JSON.stringify(href)};`);
    }
    const entryFile = `${root}${SEPARATOR}seam-graph-entry.ts`;
    await Deno.writeTextFile(entryFile, `${entry.join('\n')}\n`);
    const output = await new Deno.Command(Deno.execPath(), {
      args: ['info', '--json', '--no-config', '--no-lock', entryFile],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    if (!output.success) {
      throw new Error(`deno info failed: ${new TextDecoder().decode(output.stderr)}`);
    }
    const graph = JSON.parse(new TextDecoder().decode(output.stdout)) as {
      readonly modules: readonly {
        readonly specifier: string;
        readonly error?: string;
        readonly dependencies?: readonly { readonly specifier: string }[];
      }[];
    };
    const specifiers = new Map<string, string[]>();
    for (const module of graph.modules) {
      const path = mirrored.get(module.specifier);
      if (path === undefined) continue;
      if (module.error) throw new Error(`Registry source does not parse: ${path}: ${module.error}`);
      specifiers.set(path, (module.dependencies ?? []).map((dependency) => dependency.specifier));
    }
    for (const path of sources.keys()) {
      if (!specifiers.has(path)) throw new Error(`Module graph omitted registry source ${path}`);
    }
    return specifiers;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/** `@import` specifiers of a stylesheet; comments and other string values are skipped. */
export function cssImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  let index = 0;
  const readString = (): string => {
    const quote = source[index++];
    let value = '';
    while (index < source.length && source[index] !== quote && source[index] !== '\n') {
      if (source[index] === '\\') {
        value += source[index + 1] ?? '';
        index += 2;
        continue;
      }
      value += source[index++];
    }
    index++;
    return value;
  };
  const skipSpace = (): void => {
    while (index < source.length && /\s/.test(source[index])) index++;
  };
  while (index < source.length) {
    const char = source[index];
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === '"' || char === "'") {
      readString();
      continue;
    }
    if (char === '@' && /^@import(?![\w-])/i.test(source.slice(index, index + 8))) {
      index += 7;
      skipSpace();
      if (source[index] === '"' || source[index] === "'") {
        specifiers.push(readString());
      } else if (/^url\(/i.test(source.slice(index, index + 4))) {
        index += 4;
        skipSpace();
        if (source[index] === '"' || source[index] === "'") specifiers.push(readString());
        else {
          const close = source.indexOf(')', index);
          const stop = close === -1 ? source.length : close;
          specifiers.push(source.slice(index, stop).trim());
          index = stop;
        }
      }
      continue;
    }
    index++;
  }
  return specifiers;
}

/** Check every relative import against owned files, declared seams and layer direction. */
export async function auditCompositionSeams(
  registry: SeamRegistry,
  readSource: (path: string) => string,
): Promise<{ readonly findings: readonly SeamFinding[]; readonly seams: readonly Seam[] }> {
  const byName = new Map(registry.items.map((item) => [item.name, item]));
  const owners = new Map<string, string[]>();
  const code = new Map<string, string>();
  const styles = new Map<string, string>();
  // A stylesheet resolves where it is installed: `@assets/ui/x.css` and `~/x.css` targets map
  // into one app-relative namespace shared by every item.
  const location = (file: SeamFile): string =>
    STYLE.test(file.path) && file.target
      ? normalize(file.target.replace(/^~\//, '').replace(/^@/, ''))
      : normalize(file.path);
  for (const item of registry.items) {
    for (const file of item.files ?? []) {
      const path = normalize(file.path);
      const at = location(file);
      owners.set(at, [...(owners.get(at) ?? []), item.name]);
      if (CODE.test(path) && !code.has(path)) code.set(path, readSource(path));
      if (STYLE.test(path) && !styles.has(path)) styles.set(path, readSource(path));
    }
  }
  const graph = await moduleGraphSpecifiers(code);
  const specifiersOf = (path: string): readonly string[] =>
    graph.get(path) ?? (styles.has(path) ? cssImportSpecifiers(styles.get(path)!) : []);
  const closure = (name: string): Set<string> => {
    const seen = new Set<string>();
    const visit = (current: string): void => {
      for (const dependency of byName.get(current)?.registryDependencies ?? []) {
        if (seen.has(dependency)) continue;
        seen.add(dependency);
        visit(dependency);
      }
    };
    visit(name);
    return seen;
  };
  const layerOf = (name: string): number | undefined => byName.get(name)?.meta?.netscript?.layer;
  const findings: SeamFinding[] = [];
  const seams = new Map<string, Seam>();
  for (const item of registry.items) {
    const direct = new Set(item.registryDependencies ?? []);
    const reachable = closure(item.name);
    for (const file of item.files ?? []) {
      const path = normalize(file.path);
      for (const specifier of specifiersOf(path)) {
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
        const target = normalize(join(dirname(location(file)), specifier));
        const report = (kind: SeamFinding['kind'], owner?: string) =>
          findings.push({ kind, item: item.name, file: file.path, specifier, owner });
        const candidates = owners.get(target);
        if (!candidates) {
          report('unresolved');
          continue;
        }
        if (candidates.includes(item.name)) continue;
        // Shared files (theme assets) are satisfied by any declared owner.
        const owner = candidates.find((name) => direct.has(name)) ??
          candidates.find((name) => reachable.has(name)) ?? candidates[0];
        const ownerLayer = layerOf(owner);
        if (ownerLayer === undefined) {
          if (!reachable.has(owner)) report('unreachable', owner);
          continue;
        }
        if (!direct.has(owner)) {
          report('undeclared', owner);
          continue;
        }
        const itemLayer = layerOf(item.name);
        if (itemLayer !== undefined && ownerLayer > itemLayer) report('upward', owner);
        seams.set(`${item.name}>${owner}`, { item: item.name, dependency: owner });
      }
    }
  }
  return {
    findings,
    seams: [...seams.values()].sort((left, right) =>
      `${left.item}>${left.dependency}`.localeCompare(`${right.item}>${right.dependency}`)
    ),
  };
}

const AUTHORED = JSON.parse(
  await Deno.readTextFile(new URL('../../registry.json', import.meta.url)),
) as SeamRegistry;

const readRepoSource = (path: string): string =>
  Deno.readTextFileSync(nativeJoin(REPO_ROOT, ...path.split('/')));

function formatFindings(findings: readonly SeamFinding[]): string {
  return findings.map((finding) =>
    `${finding.kind}: ${finding.item} (${finding.file}) imports ${finding.specifier}${
      finding.owner ? ` owned by ${finding.owner}` : ''
    }`
  ).join('\n');
}

Deno.test('every registry relative import is an owned file or a declared composition seam', async () => {
  const { findings, seams } = await auditCompositionSeams(AUTHORED, readRepoSource);
  assertEquals(findings, [], formatFindings(findings));
  // The audit actually inspected the known seams; an empty scan must not pass silently.
  for (
    const expected of [
      'alert-dialog>button',
      'command-palette>kbd',
      'command-palette>spinner',
      'data-table>card',
      'form-field>label',
      'hover-card>avatar',
      'icon-button>button',
    ]
  ) {
    assert(
      seams.some((seam) => `${seam.item}>${seam.dependency}` === expected),
      `expected declared seam ${expected}; found ${seams.map((s) => `${s.item}>${s.dependency}`)}`,
    );
  }
});

Deno.test('the legacy manifest and embedded registry carry the same declared seams', () => {
  const authored = new Map(AUTHORED.items.map((item) => [item.name, item]));
  for (const item of freshUiRegistryManifest.items) {
    assertEquals(
      item.registryDependencies ?? [],
      authored.get(item.name)?.registryDependencies ?? [],
      `registry.manifest.ts dependencies for ${item.name}`,
    );
  }
  for (const item of freshUiRegistryJson.items) {
    assertEquals(
      item.registryDependencies ?? [],
      authored.get(item.name)?.registryDependencies ?? [],
      `embedded registry dependencies for ${item.name}`,
    );
  }
  for (const item of AUTHORED.items) {
    for (const dependency of item.registryDependencies ?? []) {
      assert(authored.has(dependency), `${item.name} declares unknown dependency ${dependency}`);
    }
  }
});

// --- negative controls --------------------------------------------------------------------

const ui = (name: string) => `packages/fresh-ui/registry/components/ui/${name}`;
const fixture = (
  overrides: Partial<Record<string, readonly string[]>>,
  layers: Readonly<Record<string, number>> = {},
): SeamRegistry => ({
  items: [
    { name: 'cn', files: [{ path: 'packages/fresh-ui/registry/lib/cn.ts' }] },
    { name: 'theme-seed', registryDependencies: ['cn'], files: [] },
    {
      name: 'button',
      registryDependencies: overrides.button ?? ['theme-seed'],
      files: [{ path: ui('button.tsx') }],
      meta: { netscript: { layer: layers.button ?? 2 } },
    },
    {
      name: 'relay',
      registryDependencies: overrides.relay ?? ['button'],
      files: [],
      meta: { netscript: { layer: 2 } },
    },
    {
      name: 'alert-dialog',
      registryDependencies: overrides['alert-dialog'] ?? ['theme-seed', 'button'],
      files: [{ path: ui('alert-dialog.tsx') }],
      meta: { netscript: { layer: layers['alert-dialog'] ?? 2 } },
    },
  ],
});
const sources = (alertDialog: string) => (path: string): string =>
  path.endsWith('alert-dialog.tsx') ? alertDialog : 'export const x = 1;\n';
const IMPORTS_BUTTON =
  "import { cn } from '../../lib/cn.ts';\nimport { Button } from './button.tsx';\n";

Deno.test('[negative] an undeclared ./button.tsx import fails the lint', async () => {
  const declared = await auditCompositionSeams(fixture({}), sources(IMPORTS_BUTTON));
  assertEquals(declared.findings, []);
  assertEquals(declared.seams, [{ item: 'alert-dialog', dependency: 'button' }]);
  const undeclared = await auditCompositionSeams(
    fixture({ 'alert-dialog': ['theme-seed'] }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(undeclared.findings.map(({ kind, item, owner }) => ({ kind, item, owner })), [
    { kind: 'undeclared', item: 'alert-dialog', owner: 'button' },
  ]);
});

Deno.test('[negative] a seam reachable only transitively must still be declared directly', async () => {
  const { findings } = await auditCompositionSeams(
    fixture({ 'alert-dialog': ['theme-seed', 'relay'] }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(findings.map((finding) => finding.kind), ['undeclared']);
});

Deno.test('[negative] type-only, re-export, side-effect and dynamic imports are seams too', async () => {
  for (
    const statement of [
      "import type { ButtonProps } from './button.tsx';",
      "export { Button } from './button.tsx';",
      "export * from './button.tsx';",
      "import './button.tsx';",
      "const lazy = () => import('./button.tsx');",
      "import {\n  Button,\n  type ButtonProps,\n} from './button.tsx';",
    ]
  ) {
    const { findings } = await auditCompositionSeams(
      fixture({ 'alert-dialog': ['theme-seed'] }),
      sources(statement),
    );
    assertEquals(findings.map((finding) => finding.kind), ['undeclared'], statement);
  }
});

Deno.test('[negative] imports after JSX and static template specifiers are seams too', async () => {
  for (
    const statement of [
      "export const View = () => <div></div>;\nconst lazy = () => import('./button.tsx');",
      'const lazy = () => import(`./button.tsx`);',
      "export const View = () => <span>a</span>;\nexport { Button } from './button.tsx';",
    ]
  ) {
    const { findings } = await auditCompositionSeams(
      fixture({ 'alert-dialog': ['theme-seed'] }),
      sources(statement),
    );
    assertEquals(findings.map((finding) => finding.kind), ['undeclared'], statement);
  }
});

Deno.test('[negative] an undeclared CSS @import of another item stylesheet fails', async () => {
  const registry: SeamRegistry = {
    items: [
      {
        name: 'button',
        files: [{ path: 'packages/fresh-ui/registry/styles/button.css' }],
        meta: { netscript: { layer: 2 } },
      },
      {
        name: 'alert-dialog',
        files: [{ path: 'packages/fresh-ui/registry/styles/alert-dialog.css' }],
        meta: { netscript: { layer: 2 } },
      },
    ],
  };
  const css = (source: string) => (path: string) =>
    path.endsWith('alert-dialog.css') ? source : '.x {}\n';
  for (
    const rule of [
      '@import "./button.css";',
      "@import url('./button.css') layer(components);",
      '@import url(./button.css);',
    ]
  ) {
    const { findings } = await auditCompositionSeams(registry, css(rule));
    assertEquals(findings.map((finding) => finding.kind), ['undeclared'], rule);
  }
  const commented = await auditCompositionSeams(
    registry,
    css('/* @import "./button.css"; */\n.a {}'),
  );
  assertEquals(commented.findings, []);
});

Deno.test('[negative] stylesheet imports resolve against install targets, not source paths', async () => {
  // The sources live in different folders; only their targets share `assets/ui/`.
  const registry = (declared: readonly string[]): SeamRegistry => ({
    items: [
      {
        name: 'button',
        files: [{
          path: 'packages/fresh-ui/registry/a/button.css',
          target: '@assets/ui/button.css',
        }],
        meta: { netscript: { layer: 2 } },
      },
      {
        name: 'alert-dialog',
        registryDependencies: declared,
        files: [{
          path: 'packages/fresh-ui/registry/b/dialog.css',
          target: '@assets/ui/dialog.css',
        }],
        meta: { netscript: { layer: 2 } },
      },
    ],
  });
  const css = (path: string) => path.endsWith('dialog.css') ? "@import './button.css';\n" : '';
  assertEquals((await auditCompositionSeams(registry(['button']), css)).findings, []);
  const undeclared = await auditCompositionSeams(registry([]), css);
  assertEquals(undeclared.findings.map(({ kind, owner }) => ({ kind, owner })), [
    { kind: 'undeclared', owner: 'button' },
  ]);
});

Deno.test('comments and strings that mention an import are not seams', async () => {
  const source = [
    '/**',
    " * @example import { Button } from './button.tsx';",
    ' */',
    "// import { Button } from './button.tsx';",
    'const text = "import { Button } from \'./button.tsx\'";',
    "const template = `${'x'} from './button.tsx'`;",
    "const pattern = /\\/\\*from '.\\/button.tsx'/;",
    "export const from = './button.tsx';",
  ].join('\n');
  const { findings, seams } = await auditCompositionSeams(
    fixture({ 'alert-dialog': ['theme-seed'] }),
    sources(source),
  );
  assertEquals(findings, []);
  assertEquals(seams, []);
});

Deno.test('[negative] an L2 item importing a higher-layer item fails', async () => {
  const { findings } = await auditCompositionSeams(
    fixture({}, { button: 3, 'alert-dialog': 2 }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(findings.map((finding) => finding.kind), ['upward']);
  // L3 composing a declared L2 item is the intended direction.
  const down = await auditCompositionSeams(
    fixture({}, { button: 2, 'alert-dialog': 3 }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(down.findings, []);
});

Deno.test('[negative] unresolved imports and unreachable foundation helpers fail', async () => {
  const missing = await auditCompositionSeams(
    fixture({}),
    sources("import { x } from './gone.tsx';"),
  );
  assertEquals(missing.findings.map((finding) => finding.kind), ['unresolved']);
  const unreachable = await auditCompositionSeams(
    fixture({ 'alert-dialog': ['button'], button: [] }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(unreachable.findings.map(({ kind, owner }) => ({ kind, owner })), [
    { kind: 'unreachable', owner: 'cn' },
  ]);
});

Deno.test('[negative] injecting ./button.tsx into a real registry component fails the lint', async () => {
  const target = 'packages/fresh-ui/registry/components/ui/badge.tsx';
  const original = readRepoSource(target);
  assert(!original.includes("'./button.tsx'"), 'control assumes badge does not import button');
  const { findings } = await auditCompositionSeams(
    AUTHORED,
    (path) =>
      path === target
        ? `import { Button } from './button.tsx';\n${original}`
        : readRepoSource(path),
  );
  assertEquals(findings.map(({ kind, item, owner }) => ({ kind, item, owner })), [
    { kind: 'undeclared', item: 'badge', owner: 'button' },
  ]);
});
