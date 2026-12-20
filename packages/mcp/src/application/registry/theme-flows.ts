import {
  buildTheme,
  formatThemeCode,
  listThemeDocuments,
  THEME_BUILDER_URL,
  themePreviewFragment,
} from '@netscript/fresh-ui/theme';
import { isRecord } from '../../domain/schema.ts';
import type { ToolFlow } from '../../domain/tool-types.ts';

/** Pure builder operations. Neither tool reads files, executes commands or fetches URLs. */
export const themeFlows: Readonly<Record<'list_themes' | 'build_theme', ToolFlow>> = {
  list_themes: () => Promise.resolve({ ok: true, value: { themes: listThemeDocuments() } }),
  build_theme(input) {
    try {
      if (!isRecord(input)) throw new Error('Supply a base theme.');
      const document = buildTheme(input.base, input.settings);
      return Promise.resolve({
        ok: true,
        value: {
          document,
          code: formatThemeCode(document),
          previewUrl: THEME_BUILDER_URL + themePreviewFragment(document),
        },
      });
    } catch (error) {
      return Promise.resolve({
        ok: false,
        error: {
          code: 'INVALID_THEME',
          message: error instanceof Error ? error.message.slice(0, 1024) : 'Invalid theme.',
        },
      });
    }
  },
};
