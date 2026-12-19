/**
 * Portable JSON registry protocol, validation and static publishing for Fresh UI.
 *
 * @example
 * ```ts
 * import { validateRegistryItem } from '@netscript/fresh-ui/registry-v2';
 * const item = validateRegistryItem({ name: 'welcome', type: 'registry:block' });
 * ```
 * @module
 */
export {
  FRESH_UI_CORE_REGISTRY_NAMESPACE,
  isRegistryPackNamespace,
  REGISTRY_ITEM_TYPES,
} from './src/registry/registry-contract.ts';
export type {
  Registry,
  RegistryCss,
  RegistryFile,
  RegistryFont,
  RegistryItem,
  RegistryItemType,
  RegistryPack,
  RegistryPackNamespace,
  RegistryPackSource,
} from './src/registry/registry-contract.ts';
export {
  REGISTRY_ITEM_SCHEMA_URL,
  REGISTRY_SCHEMA_URL,
  validateRegistry,
  validateRegistryItem,
} from './src/registry/validate-registry.ts';

export { getStyleExtensions, STYLE_EXTENSIONS_META_KEY } from './src/registry/style-extensions.ts';
export {
  getStyleSheets,
  joinStyleSheet,
  STYLE_SHEETS_META_KEY,
} from './src/registry/style-sheets.ts';
export type { StyleExtension, StyleExtensionType } from './src/contracts/style-extension.ts';

export { buildRegistry } from './src/registry/build-registry.ts';
export type { RegistryBuildInput } from './src/registry/build-registry.ts';
