/**
 * The coverage list of a component style: `registry/styles/<style>/coverage.json` names every
 * component that somebody looked at in this style, with a fingerprint of its props, parts and CSS.
 *
 * - `styles:check` fails when a component is new, changed or gone since then.
 * - `styles:seen <style> [component ...]` writes the fingerprints after you looked.
 */
import type { ComponentContract } from '../src/contracts/component-contract.ts';
import type { Registry } from '../src/registry/registry-contract.ts';

/** Component name to the fingerprint that somebody looked at. */
export type StyleCoverage = Readonly<Record<string, string>>;

/** A component with CSS, as it is now. */
export interface StyledComponent {
  readonly name: string;
  readonly fingerprint: string;
  /** Where to look at the component. */
  readonly place: string;
}

/** Rules that only Studio Utility uses. They never change another style. */
const UTILITY_RULE = ":root:where([data-theme='studio-utility']";
const COMPONENT_PAGE = 'the component page /design-system/components/ of the docs';

/** The rules of a formatted stylesheet that other styles share, without comments and indentation. */
export function sharedRules(css: string): readonly string[] {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').split(/^\}$/m)
    .map((rule) => rule.replace(/\s+/g, ' ').trim())
    .filter((rule) => rule !== '' && !rule.startsWith(UTILITY_RULE));
}

/** Fingerprint of everything in a component that a style can draw. Prose does not count. */
export async function fingerprint(
  contract: Pick<ComponentContract, 'props' | 'parts' | 'attributes' | 'slots'> | undefined,
  css: readonly string[],
): Promise<string> {
  const values = (
    entries: Readonly<Record<string, { readonly values?: readonly string[] }>> = {},
  ) =>
    Object.entries(entries).map(([name, { values = [] }]) =>
      [name, ...[...values].sort()].join(' ')
    )
      .sort();
  const drawn = [
    values(contract?.props),
    values(contract?.attributes),
    contract?.parts.map(({ name }) => name).sort() ?? [],
    contract?.slots.map(({ name }) => name).sort() ?? [],
    css.flatMap(sharedRules),
  ];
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
      `${style}: "${name}" is no component with CSS any more. Run: ${command(name)}`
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
    const screen = name === 'shell.tsx' ? 'overview' : name.slice(0, -'.tsx'.length);
    screens.set(screen, (screens.get(screen) ?? '') + source);
  }
  return screens;
}

/**
 * Read every item with CSS: components, and the stylesheets that several of them share, such as the
 * one of all form controls. The CSS of the themes is no part of a style.
 */
export async function readStyledComponents(): Promise<readonly StyledComponent[]> {
  const [registry, contracts, screens]: [
    Registry,
    { components: readonly ComponentContract[] },
    ReadonlyMap<string, string>,
  ] = await Promise.all([readJson('registry.json'), readJson('contracts.json'), readScreens()]);
  const components = registry.items
    .map(({ name, files = [] }) => ({
      name,
      css: files.map(({ path }) => path)
        .filter((path) => path.endsWith('.css') && !path.includes('/registry/theme/')).sort(),
    }))
    .filter(({ css }) => css.length > 0)
    .sort((a, b) => a.name < b.name ? -1 : 1);
  return await Promise.all(components.map(async ({ name, css }) => {
    const screen = [...screens].find(([, source]) => source.includes(`/${name}.tsx'`))?.[0];
    return {
      name,
      fingerprint: await fingerprint(
        contracts.components.find((contract) => contract.name === name),
        await Promise.all(
          css.map((path) => Deno.readTextFile(new URL(`../../${path}`, packageRoot))),
        ),
      ),
      place: screen ? `the screen "${screen}" of the theme builder` : COMPONENT_PAGE,
    };
  }));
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

/** Check the list of every style that a theme names in `meta.preset.style`. */
export async function checkStyles(): Promise<readonly string[]> {
  const registry: Registry = await readJson('registry.json');
  const styles = new Set(
    registry.items.map(({ meta }) => (meta?.preset as { style?: string } | undefined)?.style)
      .filter((style) => style !== undefined)
      .map((style) => style.replace(/^style-/, '')),
  );
  const components = await readStyledComponents();
  const findings = await Promise.all(
    [...styles].sort().map(async (style) =>
      checkStyleCoverage(style, await readCoverage(style), components)
    ),
  );
  return findings.flat();
}

async function markSeen(style: string, names: readonly string[]): Promise<void> {
  const components = await readStyledComponents();
  const chosen = names.length > 0 ? names : components.map(({ name }) => name);
  const list = { ...await readCoverage(style) };
  for (const name of chosen) {
    const component = components.find((component) => component.name === name);
    if (component) list[name] = component.fingerprint;
    else if (name in list) delete list[name];
    else throw new Error(`"${name}" is no component with CSS.`);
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
    console.log(findings.join('\n') || 'Every style covers every component.');
    if (findings.length > 0) Deno.exit(1);
  } else if (command === 'seen' && style) {
    await markSeen(style.replace(/^style-/, ''), names);
  } else {
    console.error('Use: deno task styles:check, or deno task styles:seen <style> [component ...]');
    Deno.exit(2);
  }
}
