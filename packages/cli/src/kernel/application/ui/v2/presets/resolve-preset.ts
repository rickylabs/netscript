import {
  parseThemeDocument,
  readThemeJson,
  THEME_JSON_LIMIT,
  ThemeCodeError,
} from '@netscript/fresh-ui/theme';
import { decodeUiPreset, type UiPreset, UiPresetSchema } from '../../../../domain/ui/ui-preset.ts';
import { parseUiRegistryJson, uiRegistryUrl } from '../../../../domain/ui/ui-config.ts';
import type { UiRegistryDependencies } from '../registry-client.ts';

/** Validated selection retains fetched bytes for application without a second request. */
export type ResolvedUiPreset =
  | { readonly kind: 'preset'; readonly preset: UiPreset }
  | { readonly kind: 'remote'; readonly url: string; readonly deps: UiRegistryDependencies };

/** Local theme documents have a JSON extension. HTTP preset URLs keep their transport. */
export function isThemeFile(input: string): boolean {
  return /\.json$/i.test(input) &&
    (!/^[a-z][a-z0-9+.-]*:/i.test(input) || /^[a-z]:[\\/]/i.test(input));
}

/**
 * Reject oversized local documents before reading them. Check again after reading for virtual
 * filesystems without size metadata and files that changed since stat.
 */
export async function readThemeFile(path: string, fs: UiRegistryDependencies['fs']) {
  const info = await fs.stat(path);
  if (!info.isFile) throw new Error('Choose a regular theme JSON file.');
  const tooLarge = () => new Error('Choose a theme file of at most 16 KiB.');
  if (info.size !== undefined && info.size > THEME_JSON_LIMIT) throw tooLarge();
  const text = await fs.readFile(path);
  if (text.length > THEME_JSON_LIMIT || new TextEncoder().encode(text).length > THEME_JSON_LIMIT) {
    throw tooLarge();
  }
  return readThemeJson(text);
}

/** Distinguish local share links from fetched preset JSON and portable registry items. */
export async function resolveUiPreset(
  input: string,
  deps: UiRegistryDependencies,
): Promise<ResolvedUiPreset> {
  if (isThemeFile(input)) {
    return await registeredPreset(await readThemeFile(input, deps.fs), deps);
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(input)) {
    return await registeredPreset(decodeUiPreset(input), deps);
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Invalid UI preset URL');
  }
  if (url.username || url.password) throw new Error('UI preset URLs cannot contain credentials');
  if (url.searchParams.has('preset') || url.hash.startsWith('#theme=')) {
    if (!url.hash.startsWith('#theme=') && !url.searchParams.get('preset')) {
      throw new Error('UI share URL has an empty preset parameter');
    }
    // Share links carry choices in the query or fragment; their origin follows the shared transport rule.
    url.search = '';
    url.hash = '';
    uiRegistryUrl(url.href);
    return await registeredPreset(decodeUiPreset(input), deps);
  }
  const target = uiRegistryUrl(input);
  if (!deps.transport) throw new Error('Remote UI preset transport is not configured');
  let content: string;
  try {
    content = await deps.transport.read(target, {}, AbortSignal.timeout(30_000));
  } catch {
    throw new Error('Could not fetch UI preset URL; check the URL and HTTP access');
  }
  const payload = parseUiRegistryJson(content);
  if (payload && typeof payload === 'object' && 'version' in payload && !('type' in payload)) {
    if (payload.version === 2) {
      let document: UiPreset;
      try {
        document = parseThemeDocument(payload);
      } catch (error) {
        if (!(error instanceof ThemeCodeError)) throw error;
        throw new Error(`Invalid UI preset JSON: ${error.message}`, { cause: error });
      }
      return await registeredPreset(document, deps);
    }
    const preset = UiPresetSchema.safeParse(payload);
    if (!preset.success) throw new Error(`Invalid UI preset JSON: ${preset.error.message}`);
    return await registeredPreset(preset.data, deps);
  }
  const { validateRegistryItem } = await import('@netscript/fresh-ui/registry-v2');
  const item = validateRegistryItem(payload);
  if (!['registry:theme', 'registry:base'].includes(item.type)) {
    throw new Error('URL preset must be a registry:theme or registry:base item');
  }
  const transport = deps.transport;
  return {
    kind: 'remote',
    url: target,
    deps: {
      ...deps,
      transport: {
        read: (url, headers, signal) =>
          url === target ? Promise.resolve(content) : transport.read(url, headers, signal),
      },
    },
  };
}

/** All code/share/JSON forms must select a known theme before init can write a scaffold. */
async function registeredPreset(
  preset: UiPreset,
  deps: UiRegistryDependencies,
): Promise<ResolvedUiPreset> {
  if (preset.theme && !(await deps.tokenEngine?.defaults())?.presets.includes(preset.theme)) {
    throw new Error(
      `Unknown token preset: ${preset.theme}; theme must name a registered built-in token preset`,
    );
  }
  return { kind: 'preset', preset };
}
