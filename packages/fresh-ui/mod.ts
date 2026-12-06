/**
 * @module
 * Stable runtime entrypoints for `@netscript/fresh-ui`.
 *
 * Copy-based registry components and collections are defined in `freshUiRegistryManifest` (`@netscript/fresh-ui/registry`).
 * Copy-based registry components and islands intentionally remain on
 * workspace-local deep paths so applications can own and evolve them
 * after copy. This root entrypoint exposes only the supported helper
 * utilities that are safe to consume as package runtime dependencies.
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
  type PrimitiveChild,
  type PrimitiveChildren,
  type PrimitiveNode,
  resolveRiskTone,
  resolveStatusTone,
  RISK_TONE_BY_LEVEL,
  type SharedRiskKey,
  type SharedStatusKey,
  STATUS_TONE_BY_KEY,
  type StatusTone,
  useIconSet,
  type VisuallyHiddenStyle,
} from './primitives.tsx';
export {
  DATA_GRID_CELL_VARIANTS,
  DataGrid,
  type DataGridCellVariant,
  type DataGridColumn,
  type DataGridNode,
  type DataGridProps,
  type DataGridRenderable,
  type DataGridRow,
  type DataGridRowActionContext,
  type DataGridSelectionContext,
  type DataGridState,
} from './src/presentation/data-grid.tsx';
export {
  getToast,
  REGISTRY_TOAST_QUERY_KEYS,
  type RegistryToast,
  type RegistryToastType,
  stripToastFromUrl,
  withToast,
} from './registry/lib/toast.ts';
export { cn } from './registry/lib/cn.ts';
