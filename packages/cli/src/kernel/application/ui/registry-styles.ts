import { normalize as posixNormalize } from '@std/path/posix';

import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ContainedPath, PathContainment } from '../paths/path-containment.ts';
import type { UiRegistryItem, UiRegistryManifest } from './registry.ts';

/** Marker after which `assets/styles.css` belongs to the app and survives every `ui:add`. */
export const APP_CUSTOM_STYLES_MARKER = '/* App-specific custom styles below. */';

/** Boundary of registry-managed stylesheet imports. */
export const REGISTRY_IMPORTS_MARKER = '/* Per-item CSS - ui:init writes these @import lines. */';

/** Merge registry stylesheet imports while retaining the app-owned custom tail. */
export function renderUiRegistryStyles(
  existing: string,
  added: readonly string[],
  removed: readonly string[] = [],
  themeBase?: string,
): string {
  const previous = splitAppCustomStyles(existing);
  const marker = REGISTRY_IMPORTS_MARKER;
  let base = themeBase ?? previous.managed;
  let imports: readonly string[] = themeBase === undefined
    ? []
    : readExistingPerItemImports(previous.managed, themeBase);
  const offset = previous.managed.indexOf(marker);
  if (themeBase === undefined && offset >= 0) {
    const lines = previous.managed.slice(offset + marker.length).split('\n');
    let index = 0;
    const entries: string[] = [];
    while (
      index < lines.length && (!lines[index].trim() || lines[index].trim().startsWith('@import '))
    ) {
      if (lines[index].trim()) entries.push(lines[index].trim());
      index++;
    }
    imports = entries;
    base = previous.managed.slice(0, offset) + lines.slice(index).join('\n');
  }
  const excluded = new Set(removed);
  return composeStylesAggregator(base, [
    ...new Set([...imports.filter((line) => !excluded.has(line)), ...added]),
  ], previous.custom);
}

/** A stylesheet aggregator whose target and theme base are already resolved and read. */
export interface PreparedStylesAggregator {
  /** The app's `assets/styles.css`, proven inside the project. */
  readonly target: ContainedPath;
  /** The theme's base stylesheet, read from inside the registry. */
  readonly themeStyles: string;
}

/**
 * Resolve the aggregator target inside the project and read the theme base from inside the
 * registry, before the first component write.
 *
 * The theme is the requested theme item or, failing that, the manifest's theme: an incremental
 * `ui add` of a component restyles against the registry's theme without naming it. Either way its
 * disk-backed source goes through the registry's containment resolver, so a theme item pointing
 * outside the registry is refused rather than copied into the app.
 *
 * @throws {PathContainmentError} when `assets/styles.css` lands outside the project or the theme
 * source lands outside the registry.
 */
export async function prepareStylesAggregator(input: {
  readonly registry?: PathContainment;
  readonly registryContent?: Readonly<Record<string, string>>;
  readonly project: PathContainment;
  readonly manifest: UiRegistryManifest;
  readonly items: readonly UiRegistryItem[];
  readonly fs: FileSystemPort;
}): Promise<PreparedStylesAggregator> {
  const themeItem = input.items.find((item) => item.kind === 'theme') ??
    input.manifest.items.find((item) => item.kind === 'theme');
  if (!themeItem) {
    throw new Error('Fresh UI registry manifest does not declare a theme item.');
  }
  const themeStylesSource = themeEntryStylesSource(themeItem);
  const target = await input.project.resolve('assets/styles.css');
  if (input.registryContent) {
    return { target, themeStyles: readRegistryContent(input.registryContent, themeStylesSource) };
  }
  if (!input.registry) {
    throw new Error('Fresh UI registry has neither a root nor embedded content.');
  }
  const source = await input.registry.resolve(themeStylesSource);
  return { target, themeStyles: await input.fs.readFile(source.path) };
}

/** Write the target app's Fresh UI stylesheet aggregator from a prepared target and theme base. */
export async function writeStylesAggregator(
  prepared: PreparedStylesAggregator,
  items: readonly UiRegistryItem[],
  fs: FileSystemPort,
): Promise<string> {
  const { themeStyles } = prepared;
  const itemImports = items.flatMap((item) =>
    item.css?.map((entry) => entry.content.trim()).filter((content) =>
      content.startsWith('@import ')
    ) ?? []
  );
  const target = prepared.target.path;
  const existing = await fs.exists(target)
    ? splitAppCustomStyles(await fs.readFile(target))
    : { managed: '', custom: '' };
  // Preserve CSS imports registered by earlier installs so that an incremental
  // `ui:add <item|collection>` appends its imports instead of regenerating the
  // aggregator from the theme base and dropping the foundation's imports.
  const existingImports = readExistingPerItemImports(existing.managed, themeStyles);
  const cssImports = [...new Set([...existingImports, ...itemImports])];
  const styles = composeStylesAggregator(themeStyles, cssImports, existing.custom);
  await fs.writeFile(target, styles);
  return target;
}

/** Split an aggregator into the registry-managed head and the app-owned tail after the marker. */
function splitAppCustomStyles(source: string): { managed: string; custom: string } {
  const normalized = source.replace(/\r\n/g, '\n');
  const marker = normalized.indexOf(APP_CUSTOM_STYLES_MARKER);
  if (marker < 0) return { managed: normalized, custom: '' };
  return {
    managed: normalized.slice(0, marker),
    custom: normalized.slice(marker + APP_CUSTOM_STYLES_MARKER.length).replace(/^\n/, ''),
  };
}

/**
 * Read the per-item `@import` lines a previous install wrote into the managed
 * head of the aggregator. Theme-base imports (the ones the theme's own
 * `styles.css` ships) are excluded so they are not duplicated below the
 * generated marker.
 */
function readExistingPerItemImports(managed: string, themeStyles: string): readonly string[] {
  const baseImports = new Set(
    themeStyles.replace(/\r\n/g, '\n').split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('@import ')),
  );
  return managed.split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('@import ') && !baseImports.has(line));
}

function themeEntryStylesSource(themeItem: UiRegistryItem): string {
  const entry = themeItem.files.find((file) => file.target.endsWith('styles.css'));
  if (!entry) {
    throw new Error(`Fresh UI theme "${themeItem.name}" does not ship a styles.css entry file.`);
  }
  return entry.source;
}

function readRegistryContent(
  registryContent: Readonly<Record<string, string>>,
  source: string,
): string {
  const content = registryContent[posixNormalize(source)];
  if (content === undefined) {
    throw new Error(`Fresh UI registry content is missing: ${source}`);
  }
  return content;
}

function composeStylesAggregator(
  themeStyles: string,
  cssImports: readonly string[],
  customStyles: string,
): string {
  const lines = themeStyles.replace(/\r\n/g, '\n').split('\n');
  const importLines: string[] = [];
  let index = 0;
  while (index < lines.length && lines[index].startsWith('@import ')) {
    importLines.push(lines[index]);
    index += 1;
  }
  while (index < lines.length && lines[index].trim() === '') index += 1;
  const rest = lines.slice(index).join('\n').trimEnd();
  const importBlock = [
    ...importLines,
    '',
    REGISTRY_IMPORTS_MARKER,
    ...cssImports,
    '',
  ].join('\n');
  return `${importBlock}${rest}\n\n${APP_CUSTOM_STYLES_MARKER}\n${customStyles}`;
}
