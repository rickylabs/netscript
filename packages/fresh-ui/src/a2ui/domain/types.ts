/**
 * Public contract and compiler option types for `@netscript/fresh-ui/a2ui`.
 *
 * @module
 */

import type { ComponentContract } from '../../contracts/component-contract.ts';

/** Single canonical A2UI v1.0 catalog identifier URI for `@netscript/fresh-ui`. */
export const FRESH_UI_A2UI_CATALOG_ID =
  'https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json' as const;

/** Compiled A2UI v1.0 component schema enriched with real Fresh-UI contract provenance. */
export interface FreshUiA2uiComponentSchema {
  /** UAX #31 PascalCase A2UI component identifier (e.g. `DataTable`, `Badge`, `CodeBlock`). */
  readonly name: string;
  /** Human-readable component summary. */
  readonly description?: string;
  /** Required serializable property names. */
  readonly requiredProps?: readonly string[];
  /** Optional allowed parent component names. */
  readonly allowedParents?: readonly string[];
  /** Optional allowed child component names. */
  readonly allowedChildren?: readonly string[];
  /** Serialized A2UI property schemas (`enum`, `allowBinding`, `kind: 'child' | 'childList' | 'action'`). */
  readonly properties?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Original kebab-case Fresh-UI contract identifier (e.g. `data-table`). */
  readonly contractName: string;
  /** Owner-approved Figma component spec ID (e.g. `D2`, `D5`, `D8`, `B1`, `L3`). */
  readonly specId: string;
  /** Inventory category from `contracts.json`. */
  readonly category: string;
  /** Semantic Figma/DTCG token roles used by this component. */
  readonly tokenRoles: readonly string[];
  /** APG pattern URL or native HTML semantics note. */
  readonly apg: string;
}

/** Structural A2UI v1.0 catalog definition compatible with `@netscript/ai/a2ui`. */
export interface A2uiCatalogLike {
  /** Globally unique catalog URI. */
  readonly catalogId: string;
  /** Optional human-readable catalog title. */
  readonly title?: string;
  /** Component schemas keyed by UAX #31 PascalCase component name. */
  readonly components?: Readonly<Record<string, { readonly name: string }>>;
  /** Optional catalog function schemas. */
  readonly functions?: Readonly<Record<string, { readonly name: string }>>;
}

/** Compiled Fresh-UI A2UI v1.0 catalog returned by {@link compileFreshUiA2uiCatalog}. */
export interface FreshUiA2uiCatalog extends A2uiCatalogLike {
  /** Canonical catalog URI (`FRESH_UI_A2UI_CATALOG_ID` by default). */
  readonly catalogId: string;
  /** Human-readable catalog title. */
  readonly title: string;
  /** Compiled Fresh-UI component schemas keyed by UAX #31 PascalCase name. */
  readonly components: Readonly<Record<string, FreshUiA2uiComponentSchema>>;
}

/** Minimal `fresh-ui.lock.json` structure accepted by {@link compileFreshUiA2uiCatalog}. */
export interface FreshUiLockFilterInput {
  /** Installed item records keyed by registry item name (standard `fresh-ui.lock.json` shape). */
  readonly items: Readonly<Record<string, unknown>> | readonly string[];
}

/** Options configuring {@link compileFreshUiA2uiCatalog}. */
export interface CompileFreshUiA2uiCatalogOptions {
  /** Override output catalog URI (defaults to {@link FRESH_UI_A2UI_CATALOG_ID}). */
  readonly catalogId?: string;
  /** Override output catalog title. */
  readonly title?: string;
  /** Include unshipped contracts (`shipped: false`); defaults to `false` (all 87 shipped only). */
  readonly includeUnshipped?: boolean;
  /** Filter components to those installed in an application's `fresh-ui.lock.json`. */
  readonly installedLock?: FreshUiLockFilterInput;
  /** Explicit component allowlist (accepts kebab-case contract names or PascalCase A2UI names). */
  readonly include?: readonly string[];
  /** Explicit component denylist (accepts kebab-case contract names or PascalCase A2UI names). */
  readonly exclude?: readonly string[];
  /** Additional app-owned contracts (e.g. `FlowDiagram`, `ApprovalCard`) merged into the catalog. */
  readonly appContracts?: readonly ComponentContract[];
}
