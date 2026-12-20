import { z } from 'zod';
import { UI_DEFAULT_STYLE, type UiConfig } from '../../../../domain/ui/ui-config.ts';
import { canonicalUiRef, type UiRegistryClient } from '../registry-client.ts';

/** Theme identity and the component style it names, as the registry item records them. */
const presetMetadata = z.object({ id: z.string(), style: z.string().min(1).optional() })
  .passthrough();

/** The registry item of a built-in theme, with its documents and its component style. */
export async function findThemeItem(client: UiRegistryClient, preset: string) {
  for (const item of (await client.catalog()).items) {
    if (item.type !== 'registry:theme') continue;
    const metadata = presetMetadata.safeParse(item.meta?.preset).data;
    if (metadata?.id !== preset) continue;
    return { item, style: canonicalUiRef(metadata.style ?? UI_DEFAULT_STYLE) };
  }
  return undefined;
}

/**
 * The component style that an app takes on with a theme, when its current style is another one.
 *
 * A style from another registry is the choice of the app, so a theme does not replace it.
 */
export async function themeStyleChange(
  client: UiRegistryClient,
  preset: string | undefined,
  config: UiConfig,
): Promise<string | undefined> {
  const current = canonicalUiRef(config.style);
  if (!preset || /^(https?:|github:|@)/.test(current)) return undefined;
  const style = (await findThemeItem(client, preset))?.style;
  return style === current ? undefined : style;
}
