/**
 * Shape settings of the theme builder: corners, density, shadows, borders and lines.
 *
 * @module
 */
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';

/** Settings that change corners. The first one counts for all parts without an own value. */
export const CORNER_SETTINGS = [
  'corners',
  'card-corners',
  'button-corners',
  'field-corners',
] as const;
/** Settings that change the shape of the parts of an app. */
export const SHAPE_SETTINGS = [
  'corners',
  'card-corners',
  'button-corners',
  'field-corners',
  'density',
  'shadows',
  'borders',
  'lines',
] as const;
/** The name of a shape setting. */
export type ShapeSettingName = typeof SHAPE_SETTINGS[number];
/** Values by setting. A setting without a value keeps the one of the theme. */
export type ShapeSettings = Pick<ThemeSettings, ShapeSettingName>;
