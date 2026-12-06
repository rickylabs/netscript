import {
  decodeUiPreset,
  encodeUiPreset,
} from '../../../packages/cli/src/kernel/domain/ui/ui-preset.ts';
import { COMPONENT_STYLES, DEFAULT_ICON_LIBRARY, ICON_LIBRARIES } from './catalog.ts';

/** Builder choices a preset code can carry. */
export interface BuilderChoice {
  readonly theme: string;
  readonly iconLibrary: string;
}

/** Reject choices the local CLI cannot reproduce instead of silently discarding them. */
export function supportedPreset(input: string, themes: readonly string[]): BuilderChoice {
  const choice = decodeUiPreset(input);
  if (!choice.theme || !themes.includes(choice.theme)) {
    throw new Error('Choose a shipped theme preset.');
  }
  if (choice.style && !COMPONENT_STYLES.some((style) => style.id === choice.style)) {
    throw new Error('Only Utility component style is available.');
  }
  if (choice.font) throw new Error('This builder uses the fonts supplied by each preset.');
  const iconLibrary = choice.iconLibrary ?? DEFAULT_ICON_LIBRARY;
  if (!ICON_LIBRARIES.some((set) => set.id === iconLibrary)) {
    throw new Error('Choose a built-in icon set: lucide, sharp, geometric or minimal.');
  }
  return { theme: choice.theme, iconLibrary };
}

/** The code the builder shares; the default icon set is omitted so plain theme codes stay stable. */
export function builderCode(choice: BuilderChoice): string {
  return encodeUiPreset({
    version: 1,
    theme: choice.theme,
    style: COMPONENT_STYLES[0].id,
    ...(choice.iconLibrary === DEFAULT_ICON_LIBRARY ? {} : { iconLibrary: choice.iconLibrary }),
  });
}
