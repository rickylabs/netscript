import { resolve } from '@std/path';
import { formatThemeCode, radiusToCorners, THEME_SETTINGS } from '@netscript/fresh-ui/token-config';
import type { FileSystemPort } from '../../../../ports/file-system-port.ts';
import {
  assertTokenApp,
  createTokenContainment,
  resolveRecordedAppPreset,
} from '../../../tokens/token-files.ts';
import { readAppThemeState } from '../../../tokens/apply-brand-theme.ts';
import { readUiConfig } from '../config-lock.ts';

/** The look of an app as a theme code, with the parts that a code cannot hold. */
export interface AppThemeCode {
  readonly code: string;
  readonly notes: readonly string[];
}

/** Read the theme and the settings of an app as the code that gives another app the same look. */
export async function readAppThemeCode(root: string, fs: FileSystemPort): Promise<AppThemeCode> {
  const app = resolve(root);
  const project = await createTokenContainment(app, fs);
  await assertTokenApp(app, fs, project);
  const config = await readUiConfig(app, fs);
  const { aliases, iconLibrary } = config;
  const theme = await resolveRecordedAppPreset(app, fs, project, aliases.assets);
  if (!theme) {
    throw new Error(
      'This app has no recorded theme. Set one with `netscript ui:apply --preset <theme>`.',
    );
  }
  const { settings, themeCss } = await readAppThemeState(app, config, fs);
  const notes: string[] = [];
  if (!settings && themeCss !== undefined) {
    notes.push(
      `${aliases.assets}/tokens.css has brand settings that are not recorded, so the code does not hold them. Run \`netscript ui:theme\` with these settings again.`,
    );
  }
  const { radius, font, ...brand } = settings ?? {};
  const corners = brand.corners ?? (radius ? radiusToCorners(radius) : undefined);
  if (font) notes.push(`A code cannot hold a custom font stack: ${font}.`);
  const icons = THEME_SETTINGS.find(({ name }) => name === 'icons')?.values?.includes(iconLibrary);
  if (!icons) notes.push(`A code cannot hold the icon set "${iconLibrary}".`);
  return {
    code: formatThemeCode({
      theme,
      settings: {
        ...brand,
        ...(corners ? { corners } : {}),
        ...(icons ? { icons: iconLibrary } : {}),
      },
    }),
    notes,
  };
}
