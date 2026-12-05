/**
 * @module
 * L0 platform-contract primitives for `@netscript/fresh-ui`.
 *
 * L0 intentionally stays small: prefer Preact intrinsic elements and platform
 * attributes, and use these helpers only where they encapsulate real behavior.
 *
 * This is the stable `./primitives` entrypoint. The implementation lives in
 * `src/presentation/primitives.tsx`; this root module re-exports it so the
 * published subpath stays identical after the `src/` restructure.
 */

export {
  type BuiltInIconName,
  type BuiltInIconSetId,
  defineIconSet,
  Icon,
  ICON_PATHS,
  ICON_SETS,
  type IconFillRule,
  type IconGlyph,
  type IconGlyphDefinition,
  type IconName,
  type IconNameRegistry,
  type IconProps,
  IconProvider,
  type IconProviderProps,
  type IconSet,
  type IconSize,
  type IconStrokeLinecap,
  type IconStrokeLinejoin,
  type IconSvgAttributes,
  type IconSvgAttributeValue,
  Show,
  type ShowProps,
  SrOnly,
  useIconSet,
  VisuallyHidden,
  type VisuallyHiddenProps,
  type VisuallyHiddenStyle,
} from './src/presentation/primitives.tsx';
export type {
  PrimitiveChild,
  PrimitiveChildren,
  PrimitiveNode,
} from './src/presentation/primitives.tsx';
export {
  resolveRiskTone,
  resolveStatusTone,
  RISK_TONE_BY_LEVEL,
  type SharedRiskKey,
  type SharedStatusKey,
  STATUS_TONE_BY_KEY,
  type StatusTone,
} from './src/presentation/status-tones.ts';
