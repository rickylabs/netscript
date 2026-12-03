import { dirname, isAbsolute, relative, resolve } from '@std/path';
import type { ComponentContract } from '@netscript/fresh-ui/contracts';
import type { FreshUiA2uiCatalog, FreshUiA2uiComponentSchema } from '@netscript/fresh-ui/a2ui';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { readUiLock } from '../v2/config-lock.ts';

/** Default app-relative output path for the compiled A2UI v1.0 catalog JSON. */
export const DEFAULT_UI_CATALOG_OUT = 'ai/catalogs/app.a2ui-catalog.json';

/** Default app-relative output path for generated typed A2UI macro builder stubs. */
export const DEFAULT_UI_BUILDERS_OUT = 'ai/catalogs/builders.generated.ts';

/** Input configuring `netscript ui:catalog` catalog & macro-builder generation. */
export interface GenerateUiCatalogInput {
  /** Selected Fresh application root directory. */
  readonly root: string;
  /** Output path for compiled A2UI v1.0 catalog JSON (relative to `root`). */
  readonly out?: string;
  /** Output path for generated typed TypeScript macro builders (relative to `root`). */
  readonly builders?: string;
  /** Optional app-relative path to a JSON file declaring extra app-owned `ComponentContract[]`. */
  readonly appContractsPath?: string;
  /** Optional A2UI catalog URI override (defaults to `FRESH_UI_A2UI_CATALOG_ID`). */
  readonly catalogId?: string;
  /** Include all shipped Fresh UI contracts even when `fresh-ui.lock.json` is present. */
  readonly all?: boolean;
  /** Verify existing generated files match deterministic output without writing. */
  readonly check?: boolean;
}

/** Result returned by {@link generateUiCatalog}. */
export interface GenerateUiCatalogResult {
  readonly catalogId: string;
  readonly catalogPath: string;
  readonly buildersPath: string;
  readonly componentNames: readonly string[];
  readonly lockFiltered: boolean;
  readonly appContractCount: number;
  readonly catalogJson: string;
  readonly buildersSource: string;
}

function appContainedPath(root: string, path: string): string {
  const target = resolve(root, path);
  const rel = relative(resolve(root), target);
  if (
    isAbsolute(path) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')
  ) {
    throw new Error(`Catalog paths must stay inside the Fresh app: ${path}`);
  }
  return target;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAppContracts(raw: string, path: string): readonly ComponentContract[] {
  const parsed: unknown = JSON.parse(raw);
  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.components)
    ? parsed.components
    : null;
  if (!list) {
    throw new Error(
      `Invalid app contracts file "${path}": expected a ComponentContract[] array or { components: ComponentContract[] }.`,
    );
  }
  const contracts: ComponentContract[] = [];
  for (const [index, entry] of list.entries()) {
    if (
      !isRecord(entry) ||
      typeof entry.name !== 'string' ||
      typeof entry.specId !== 'string' ||
      typeof entry.category !== 'string' ||
      !isRecord(entry.props) ||
      !Array.isArray(entry.parts) ||
      !Array.isArray(entry.tokenRoles)
    ) {
      throw new Error(
        `Invalid ComponentContract at index ${index} in "${path}": name, specId, category, props, parts, and tokenRoles are required.`,
      );
    }
    contracts.push({
      name: entry.name,
      specId: entry.specId,
      category: entry.category,
      priority: entry.priority === 'P0' || entry.priority === 'P1' || entry.priority === 'P2'
        ? entry.priority
        : 'P1',
      shipped: entry.shipped !== false,
      props: entry.props as ComponentContract['props'],
      parts: entry.parts as ComponentContract['parts'],
      attributes:
        (isRecord(entry.attributes) ? entry.attributes : {}) as ComponentContract['attributes'],
      booleans: Array.isArray(entry.booleans) ? entry.booleans as string[] : [],
      slots: Array.isArray(entry.slots) ? entry.slots as ComponentContract['slots'] : [],
      apg: typeof entry.apg === 'string' ? entry.apg : 'native HTML',
      keyboard: Array.isArray(entry.keyboard)
        ? entry.keyboard as ComponentContract['keyboard']
        : [],
      tokenRoles: entry.tokenRoles as readonly string[],
      notes: Array.isArray(entry.notes) ? entry.notes as readonly string[] : [],
    });
  }
  return contracts;
}

function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const VALID_TS_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function formatPropertyKey(name: string): string {
  return VALID_TS_IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

function sortCatalogDeterministically(catalog: FreshUiA2uiCatalog): FreshUiA2uiCatalog {
  const sortedEntries = Object.entries(catalog.components).sort(([left], [right]) =>
    compareCodePoints(left, right)
  );
  const components: Record<string, FreshUiA2uiComponentSchema> = {};
  for (const [name, schema] of sortedEntries) {
    const sortedProps = schema.properties
      ? Object.fromEntries(
        Object.entries(schema.properties).sort(([left], [right]) => compareCodePoints(left, right)),
      )
      : undefined;
    components[name] = {
      ...schema,
      ...(sortedProps ? { properties: sortedProps } : {}),
    };
  }
  return {
    catalogId: catalog.catalogId,
    title: catalog.title,
    instructions: catalog.instructions,
    components,
  };
}

function propertyTsType(schema: Readonly<Record<string, unknown>>): string {
  if (schema.kind === 'childList') return 'A2uiChildrenInput';
  if (schema.kind === 'child') return 'A2uiChildInput';
  if (schema.kind === 'action') return 'A2uiAction';
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((value) => JSON.stringify(String(value))).join(' | ');
  }
  const allowBinding = schema.allowBinding === true;
  switch (schema.type) {
    case 'string':
      return allowBinding ? 'A2uiDynamicString' : 'string';
    case 'number':
      return allowBinding ? 'A2uiDynamicNumber' : 'number';
    case 'boolean':
      return allowBinding ? 'A2uiDynamicBoolean' : 'boolean';
    case 'array':
      return allowBinding ? 'A2uiDynamicValue' : 'readonly unknown[]';
    default:
      return 'A2uiDynamicValue';
  }
}

function renderMacroBuildersSource(catalog: FreshUiA2uiCatalog): string {
  const names = Object.keys(catalog.components).sort(compareCodePoints);
  const lines: string[] = [
    '// @generated by `netscript ui:catalog`. Do not edit by hand.',
    `// Catalog URI: ${catalog.catalogId}`,
    '',
    'import {',
    '  type A2uiAction,',
    '  type A2uiBuilderNode,',
    '  type A2uiChildInput,',
    '  type A2uiChildrenInput,',
    '  type A2uiDynamicBoolean,',
    '  type A2uiDynamicNumber,',
    '  type A2uiDynamicString,',
    '  type A2uiDynamicValue,',
    '  createFreshUiComponentBuilder,',
    '  type FreshUiBuilderBaseProps,',
    "} from '@netscript/fresh-ui/a2ui';",
    '',
    '/** Canonical A2UI v1.0 catalog identifier for this application. */',
    `export const APP_A2UI_CATALOG_ID = ${JSON.stringify(catalog.catalogId)} as const;`,
    '',
    '/** Deterministic component identifiers compiled into this application catalog. */',
    `export const APP_A2UI_COMPONENT_NAMES = [${
      names.map((name) => JSON.stringify(name)).join(', ')
    }] as const;`,
    '',
  ];

  for (const name of names) {
    const schema = catalog.components[name]!;
    const requiredSet = new Set(schema.requiredProps ?? []);
    const roles = schema.tokenRoles.length > 0 ? schema.tokenRoles.join(', ') : 'none';
    lines.push(
      `/** Props for the generated \`${name}\` macro builder (\`specId: ${schema.specId}\`, token roles: ${roles}). */`,
      `export interface ${name}MacroProps extends FreshUiBuilderBaseProps {`,
    );
    for (const [propName, propSchema] of Object.entries(schema.properties ?? {})) {
      if (propName === 'weight') continue;
      const optional = requiredSet.has(propName) ? '' : '?';
      lines.push(
        `  readonly ${formatPropertyKey(propName)}${optional}: ${propertyTsType(propSchema)};`,
      );
    }
    lines.push('}', '');
  }

  lines.push(
    '/** Typed A2UI v1.0 macro builder namespace generated from contracts and fresh-ui.lock.json. */',
    'export const appA2uiComponents: {',
  );
  for (const name of names) {
    lines.push(
      `  readonly ${name}: (props: ${name}MacroProps) => A2uiBuilderNode;`,
    );
  }
  lines.push('} = Object.freeze({');
  for (const name of names) {
    lines.push(
      `  ${name}: createFreshUiComponentBuilder<${name}MacroProps>(${
        JSON.stringify(name)
      }, APP_A2UI_CATALOG_ID),`,
    );
  }
  lines.push('});', '');
  return lines.join('\n');
}

/**
 * Compile `@netscript/fresh-ui/contracts`, optional `fresh-ui.lock.json` filtering, and optional
 * app-owned contracts into deterministic A2UI v1.0 `catalog.json` + typed macro builder stubs.
 */
export async function generateUiCatalog(
  input: GenerateUiCatalogInput,
  fs: FileSystemPort,
): Promise<GenerateUiCatalogResult> {
  const root = resolve(input.root);
  const catalogPath = appContainedPath(root, input.out ?? DEFAULT_UI_CATALOG_OUT);
  const buildersPath = appContainedPath(root, input.builders ?? DEFAULT_UI_BUILDERS_OUT);

  const [{ componentContracts }, { compileFreshUiA2uiCatalog, FRESH_UI_A2UI_CATALOG_ID }] =
    await Promise.all([
      import('@netscript/fresh-ui/contracts'),
      import('@netscript/fresh-ui/a2ui'),
    ]);

  const lock = input.all ? undefined : await readUiLock(root, fs);
  const lockFiltered = lock !== undefined;

  let appContracts: readonly ComponentContract[] = [];
  if (input.appContractsPath) {
    const resolvedContractsPath = appContainedPath(root, input.appContractsPath);
    if (!await fs.exists(resolvedContractsPath)) {
      throw new Error(`App contracts file not found: ${input.appContractsPath}`);
    }
    appContracts = parseAppContracts(
      await fs.readFile(resolvedContractsPath),
      input.appContractsPath,
    );
  }

  const compiled = sortCatalogDeterministically(
    compileFreshUiA2uiCatalog(componentContracts, {
      catalogId: input.catalogId ?? FRESH_UI_A2UI_CATALOG_ID,
      installedLock: lock ? { items: lock.items } : undefined,
      appContracts,
    }),
  );

  const catalogJson = JSON.stringify(compiled, null, 2) + '\n';
  const buildersSource = renderMacroBuildersSource(compiled);

  if (input.check) {
    const diffs: string[] = [];
    const currentCatalog = await fs.exists(catalogPath) ? await fs.readFile(catalogPath) : null;
    if (currentCatalog !== catalogJson) diffs.push(catalogPath);
    const currentBuilders = await fs.exists(buildersPath) ? await fs.readFile(buildersPath) : null;
    if (currentBuilders !== buildersSource) diffs.push(buildersPath);
    if (diffs.length > 0) {
      throw new Error(`Stale A2UI catalog artifacts:\n${diffs.join('\n')}`);
    }
  } else {
    await fs.createDir(dirname(catalogPath));
    await fs.writeFile(catalogPath, catalogJson);
    await fs.createDir(dirname(buildersPath));
    await fs.writeFile(buildersPath, buildersSource);
  }

  return {
    catalogId: compiled.catalogId,
    catalogPath,
    buildersPath,
    componentNames: Object.keys(compiled.components),
    lockFiltered,
    appContractCount: appContracts.length,
    catalogJson,
    buildersSource,
  };
}
