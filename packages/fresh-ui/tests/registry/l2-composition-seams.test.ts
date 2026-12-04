/**
 * Registry composition-seam lint (#2668).
 *
 * Every relative import in a registry source must resolve to a file owned by a registry item.
 * An import of another L2/L3 item is a composition seam: the importing item must declare it
 * directly in `registryDependencies` and must not import a higher layer. Foundation helpers
 * without a layer (`cn`, `public-types`, `toast-support`) may arrive through any declared path.
 */
import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join, normalize } from '@std/path/posix';
import { freshUiRegistryManifest } from '../../registry.manifest.ts';
import { freshUiRegistryJson } from '../../src/registry/fresh-ui-registry.ts';

interface SeamFile {
  readonly path: string;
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

const REPO_ROOT = fromFileUrl(new URL('../../../../', import.meta.url));
const SOURCE = /\.(?:ts|tsx|mts|js|jsx)(?:\.template)?$/;

/**
 * Module specifiers in source order. A small lexer skips comments, string bodies, template
 * literals and regular expressions, so a JSDoc example or a string mentioning `from './x'` is
 * never mistaken for an import.
 */
export function moduleSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  let code = '';
  let index = 0;
  const readString = (quote: string): string => {
    let value = '';
    index++;
    while (index < source.length && source[index] !== quote) {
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
  const skipTemplate = (): void => {
    index++;
    while (index < source.length && source[index] !== '`') {
      if (source[index] === '\\') {
        index += 2;
        continue;
      }
      if (source[index] === '$' && source[index + 1] === '{') {
        index += 2;
        let depth = 1;
        while (index < source.length && depth > 0) {
          const char = source[index];
          if (char === '"' || char === "'") readString(char);
          else if (char === '`') skipTemplate();
          else {
            if (char === '{') depth++;
            else if (char === '}') depth--;
            index++;
          }
        }
        continue;
      }
      index++;
    }
    index++;
  };
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index++;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === '"' || char === "'") {
      const value = readString(char);
      // A specifier follows `from`, a bare `import`, or `import(`.
      const before = code.slice(-48);
      if (/(?:^|[^\w$.])(?:from|import)\s*$|(?:^|[^\w$.])import\s*\(\s*$/.test(before)) {
        specifiers.push(value);
      }
      code += '""';
      continue;
    }
    if (char === '`') {
      skipTemplate();
      code += '``';
      continue;
    }
    if (
      char === '/' && /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn|\btypeof)\s*$/.test(code.slice(-16))
    ) {
      index++;
      let inClass = false;
      while (index < source.length && (inClass || source[index] !== '/')) {
        if (source[index] === '\\') index++;
        else if (source[index] === '[') inClass = true;
        else if (source[index] === ']') inClass = false;
        index++;
      }
      index++;
      code += '/r/';
      continue;
    }
    code += char;
    index++;
  }
  return specifiers;
}

/** Check every relative import against owned files, declared seams and layer direction. */
export function auditCompositionSeams(
  registry: SeamRegistry,
  readSource: (path: string) => string,
): { readonly findings: readonly SeamFinding[]; readonly seams: readonly Seam[] } {
  const byName = new Map(registry.items.map((item) => [item.name, item]));
  const owners = new Map<string, string[]>();
  for (const item of registry.items) {
    for (const file of item.files ?? []) {
      const path = normalize(file.path);
      owners.set(path, [...(owners.get(path) ?? []), item.name]);
    }
  }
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
      if (!SOURCE.test(file.path)) continue;
      for (const specifier of moduleSpecifiers(readSource(file.path))) {
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
        const target = normalize(join(dirname(file.path), specifier));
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

const readRepoSource = (path: string): string => Deno.readTextFileSync(join(REPO_ROOT, path));

function formatFindings(findings: readonly SeamFinding[]): string {
  return findings.map((finding) =>
    `${finding.kind}: ${finding.item} (${finding.file}) imports ${finding.specifier}${
      finding.owner ? ` owned by ${finding.owner}` : ''
    }`
  ).join('\n');
}

Deno.test('every registry relative import is an owned file or a declared composition seam', () => {
  const { findings, seams } = auditCompositionSeams(AUTHORED, readRepoSource);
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

Deno.test('[negative] an undeclared ./button.tsx import fails the lint', () => {
  const declared = auditCompositionSeams(fixture({}), sources(IMPORTS_BUTTON));
  assertEquals(declared.findings, []);
  assertEquals(declared.seams, [{ item: 'alert-dialog', dependency: 'button' }]);
  const undeclared = auditCompositionSeams(
    fixture({ 'alert-dialog': ['theme-seed'] }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(undeclared.findings.map(({ kind, item, owner }) => ({ kind, item, owner })), [
    { kind: 'undeclared', item: 'alert-dialog', owner: 'button' },
  ]);
});

Deno.test('[negative] a seam reachable only transitively must still be declared directly', () => {
  const { findings } = auditCompositionSeams(
    fixture({ 'alert-dialog': ['theme-seed', 'relay'] }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(findings.map((finding) => finding.kind), ['undeclared']);
});

Deno.test('[negative] type-only, re-export, side-effect and dynamic imports are seams too', () => {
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
    const { findings } = auditCompositionSeams(
      fixture({ 'alert-dialog': ['theme-seed'] }),
      sources(statement),
    );
    assertEquals(findings.map((finding) => finding.kind), ['undeclared'], statement);
  }
});

Deno.test('comments and strings that mention an import are not seams', () => {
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
  const { findings, seams } = auditCompositionSeams(
    fixture({ 'alert-dialog': ['theme-seed'] }),
    sources(source),
  );
  assertEquals(findings, []);
  assertEquals(seams, []);
});

Deno.test('[negative] an L2 item importing a higher-layer item fails', () => {
  const { findings } = auditCompositionSeams(
    fixture({}, { button: 3, 'alert-dialog': 2 }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(findings.map((finding) => finding.kind), ['upward']);
  // L3 composing a declared L2 item is the intended direction.
  const down = auditCompositionSeams(
    fixture({}, { button: 2, 'alert-dialog': 3 }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(down.findings, []);
});

Deno.test('[negative] unresolved imports and unreachable foundation helpers fail', () => {
  const missing = auditCompositionSeams(fixture({}), sources("import { x } from './gone.tsx';"));
  assertEquals(missing.findings.map((finding) => finding.kind), ['unresolved']);
  const unreachable = auditCompositionSeams(
    fixture({ 'alert-dialog': ['button'], button: [] }),
    sources(IMPORTS_BUTTON),
  );
  assertEquals(unreachable.findings.map(({ kind, owner }) => ({ kind, owner })), [
    { kind: 'unreachable', owner: 'cn' },
  ]);
});

Deno.test('[negative] injecting ./button.tsx into a real registry component fails the lint', () => {
  const target = 'packages/fresh-ui/registry/components/ui/badge.tsx';
  const original = readRepoSource(target);
  assert(!original.includes("'./button.tsx'"), 'control assumes badge does not import button');
  const { findings } = auditCompositionSeams(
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
