/**
 * The coverage list of a component style: `registry/styles/<style>/coverage.json` names every
 * component that somebody looked at in this style, with a fingerprint of its contract and its CSS.
 *
 * - `styles:check` fails when a component is new, changed or gone since then. It reads the styles that
 *   a theme names. Another default among listed values does not count: a style draws all of them.
 * - `styles:seen <style> [component ...]` writes the fingerprints after you looked.
 */
import type {
  ComponentContract,
  ComponentContractCatalog,
} from '../src/contracts/component-contract.ts';
import type { Registry } from '../src/registry/registry-contract.ts';
import { isSourceStyleItem } from '../src/registry/style-extensions.ts';
import { normalizeSelector, parseTopLevelCssBlocks } from '../src/tokens/theme/css-syntax.ts';

/** Component name to the fingerprint that somebody looked at. */
export type StyleCoverage = Readonly<Record<string, string>>;

/** A component, or a stylesheet that several components share, as it is now. */
export interface StyledComponent {
  readonly name: string;
  readonly fingerprint: string;
  /** Where to look at the component. */
  readonly place: string;
}

/** Rules that only Studio Utility uses. They never change another style. */
const UTILITY_RULE = ":root:where([data-theme='studio-utility']";
const COMPONENT_PAGE = 'the component page /design-system/components/ of the docs';

/** The rules that every style shares, also inside `@media` and `@container`, without comments. */
export function sharedRules(css: string): readonly string[] {
  return parseTopLevelCssBlocks(css)
    .filter(({ kind, header }) => kind !== 'comment' && !header.startsWith(UTILITY_RULE))
    .flatMap(({ kind, raw, header, body }) => {
      if (kind !== 'at-rule' || body.trim() === '') return normalizeSelector(raw);
      const rules = sharedRules(body);
      return rules.length > 0 ? `${header} { ${rules.join(' ')} }` : [];
    });
}

type DrawnContract = Pick<ComponentContract, 'props' | 'parts' | 'attributes' | 'slots'>;

/**
 * Everything in a contract that a style can draw. Callbacks, prose and plans do not count. A default
 * counts when the values are not listed, such as a height.
 */
function drawnContract({ props, parts, attributes, slots }: DrawnContract): readonly string[][] {
  const line = (name: string, ...lists: readonly (readonly unknown[] | undefined)[]) =>
    [name, ...lists.map((values = []) => values.map(String).sort().join(' '))].join(' | ');
  const planned = (attribute: string) => attributes[`data-${attribute}`]?.plannedValues ?? [];
  return [
    Object.entries(props).filter(([, { kind }]) => kind !== 'callback')
      .map(([name, { kind, values, default: value }]) =>
        line(
          name,
          values?.filter((value) => !planned(name).includes(value)),
          kind === 'number' || kind === 'text' ? [value] : [],
        )
      ),
    Object.entries(attributes).map(([name, { values, plannedValues = [], parts }]) =>
      line(name, values.filter((value) => !plannedValues.includes(value)), parts)
    ),
    parts.filter(({ planned }) => !planned).map(({ name }) => name),
    slots.map(({ name, part }) => line(name, [part])),
  ].map((lines) => lines.sort());
}

/** Fingerprint of a component: its contract and its CSS. */
export async function fingerprint(
  contract: DrawnContract | undefined,
  css: readonly string[],
): Promise<string> {
  const drawn = [...contract ? drawnContract(contract) : [], css.flatMap(sharedRules)];
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(drawn)),
  );
  return new Uint8Array(digest).toHex().slice(0, 12);
}

/** Compare the list of a style with the components. Each line says what to look at and where. */
export function checkStyleCoverage(
  style: string,
  seen: StyleCoverage,
  components: readonly StyledComponent[],
): readonly string[] {
  const command = (name: string) => `deno task styles:seen ${style} ${name}`;
  const known = new Set(components.map(({ name }) => name));
  return [
    ...components.filter(({ name, fingerprint }) => seen[name] !== fingerprint).map(
      ({ name, place }) =>
        `${style}: "${name}" ${
          name in seen ? 'changed since somebody looked at it' : 'is not in the list'
        }. Look at ${place}, then run: ${command(name)}`,
    ),
    ...Object.keys(seen).filter((name) => !known.has(name)).map((name) =>
      `${style}: "${name}" is no component any more. Run: ${command(name)}`
    ),
  ];
}

const packageRoot = new URL('../', import.meta.url);
const screensRoot = new URL('../../tools/docs-site/fresh-ui/screens/', packageRoot);
const readJson = async (path: string) =>
  JSON.parse(await Deno.readTextFile(new URL(path, packageRoot)));

/** The screens of the theme builder, as name and source. The shared frame counts as the overview. */
async function readScreens(): Promise<ReadonlyMap<string, string>> {
  const screens = new Map<string, string>();
  for await (const { name } of Deno.readDir(screensRoot)) {
    if (!name.endsWith('.tsx')) continue;
    const source = await Deno.readTextFile(new URL(name, screensRoot));
    const screen = name === 'shell.tsx' || name === 'figures.tsx'
      ? 'overview'
      : name.slice(0, -'.tsx'.length);
    screens.set(screen, (screens.get(screen) ?? '') + source);
  }
  return screens;
}

/**
 * Read every component that ships, and the stylesheets that several of them share, such as the one
 * of all form controls. The CSS of the themes and of the styles is no component.
 */
export async function readStyledComponents(
  { items }: Registry,
): Promise<readonly StyledComponent[]> {
  const [catalog, screens]: [ComponentContractCatalog, ReadonlyMap<string, string>] = await Promise
    .all([readJson('contracts.json'), readScreens()]);
  const contracts = new Map(
    catalog.components.filter(({ shipped }) => shipped)
      .map((contract) => [contract.name, contract]),
  );
  const sheets = new Map(
    items.filter((item) => !isSourceStyleItem(item)).map(({ name, files = [] }) => [
      name,
      files.map(({ path }) => path)
        .filter((path) => path.endsWith('.css') && !path.includes('/registry/theme/')).sort(),
    ]),
  );
  const names = [...sheets].filter(([, css]) => css.length > 0).map(([name]) => name);
  return await Promise.all(
    [...new Set([...contracts.keys(), ...names])].sort().map(async (name) => {
      const screen = [...screens].find(([, source]) => source.includes(`/${name}.tsx'`))?.[0];
      const css = (sheets.get(name) ?? []).map((path) =>
        Deno.readTextFile(new URL(`../../${path}`, packageRoot))
      );
      return {
        name,
        fingerprint: await fingerprint(contracts.get(name), await Promise.all(css)),
        place: screen ? `the screen "${screen}" of the theme builder` : COMPONENT_PAGE,
      };
    }),
  );
}

const coveragePath = (style: string): URL =>
  new URL(`registry/styles/${style}/coverage.json`, packageRoot);

async function readCoverage(style: string): Promise<StyleCoverage> {
  try {
    return JSON.parse(await Deno.readTextFile(coveragePath(style)));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return {};
    throw error;
  }
}

const readRegistry = (): Promise<Registry> => readJson('registry.json');

/** Check the list of every style that a theme names in `meta.preset.style`. */
export async function checkStyles(
  registry?: Registry,
  readList: (style: string) => Promise<StyleCoverage> = readCoverage,
): Promise<readonly string[]> {
  registry ??= await readRegistry();
  const styles = new Set(
    registry.items.map(({ meta }) => (meta?.preset as { style?: string } | undefined)?.style)
      .filter((style) => style !== undefined)
      .map((style) => style.replace(/^style-/, '')),
  );
  if (styles.size === 0) return [];
  const components = await readStyledComponents(registry);
  const findings = await Promise.all(
    [...styles].sort().map(async (style) =>
      checkStyleCoverage(style, await readList(style), components)
    ),
  );
  return findings.flat();
}

async function markSeen(style: string, names: readonly string[]): Promise<void> {
  const components = await readStyledComponents(await readRegistry());
  const chosen = names.length > 0 ? names : components.map(({ name }) => name);
  const list = { ...await readCoverage(style) };
  for (const name of chosen) {
    const component = components.find((component) => component.name === name);
    if (component) list[name] = component.fingerprint;
    else if (name in list) delete list[name];
    else throw new Error(`"${name}" is no component.`);
  }
  const sorted = Object.entries(list).sort(([a], [b]) => a < b ? -1 : 1);
  await Deno.mkdir(new URL('./', coveragePath(style)), { recursive: true });
  await Deno.writeTextFile(
    coveragePath(style),
    `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`,
  );
  console.log(`${style}: ${chosen.length} marked as seen, ${sorted.length} in the list.`);
}

if (import.meta.main) {
  const [command, style, ...names] = Deno.args;
  if (command === 'check') {
    const findings = await checkStyles();
    console.log(findings.join('\n') || 'Every style that a theme names covers every component.');
    if (findings.length > 0) Deno.exit(1);
  } else if (command === 'seen' && style) {
    await markSeen(style.replace(/^style-/, ''), names);
  } else {
    console.error('Use: deno task styles:check, or deno task styles:seen <style> [component ...]');
    Deno.exit(2);
  }
}
