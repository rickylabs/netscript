/**
 * Deterministic compiler projecting NetScript's Figma-backed `ComponentContract` definitions
 * (`packages/fresh-ui/contracts.json`) into the unified Fresh-UI A2UI v1.0 Catalog
 * (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`).
 *
 * Preserves real `ComponentContract` metadata (`specId`, `tokenRoles`, exact contract prop names
 * and closed enum vocabularies). Figma `nodeId` / `componentKey` enrichment is intentionally
 * deferred to Figma Code Connect.
 *
 * @module
 */

import type {
  ComponentContract,
  ComponentContractCatalog,
  ContractProp,
} from '../../contracts/component-contract.ts';
import {
  type A2uiCatalogLike,
  type CompileFreshUiA2uiCatalogOptions,
  FRESH_UI_A2UI_CATALOG_ID,
  type FreshUiA2uiCatalog,
  type FreshUiA2uiComponentSchema,
  type FreshUiLockFilterInput,
} from './types.ts';

export {
  type A2uiCatalogLike,
  type CompileFreshUiA2uiCatalogOptions,
  FRESH_UI_A2UI_CATALOG_ID,
  type FreshUiA2uiCatalog,
  type FreshUiA2uiComponentSchema,
  type FreshUiLockFilterInput,
};

const UAX31_IDENT_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

const MULTI_CHILD_SLOT_NAMES = new Set([
  'children',
  'lines',
  'tabs',
  'actions',
  'badges',
  'links',
  'filters',
  'tools',
]);

const RESERVED_A2UI_WIRE_PROPS = new Set([
  'id',
  'component',
  '@catalogId',
  '@metadata',
  '@accessibility',
  '@checks',
  'accessibility',
  'checks',
  'weight',
  '__proto__',
  'constructor',
  'prototype',
]);

// These copy-owned UI contracts describe host components. The generic model-authored
// renderer cannot implement their behavior or safely stand in for a host adapter.
const HOST_COMPONENTS = new Set([
  'a2ui-surface',
  'chips-input',
  'facts',
  'flow-diagram',
  'key-value-editor',
  'link-preview',
  'mcp-app-frame',
  'notification-actions',
  'notification-bell',
  'notification-drawer',
  'notification-feed',
  'notification-inbox',
  'notification-item',
  'notification-popover',
  'notification-preferences',
  'notification-quiet-day',
  'notification-snooze-menu',
  'notification-snooze-time-field',
  'notification-tabs',
  'notification-toast',
  'price',
  'product-card',
  'push-device-list',
  'push-permission-banner',
  'quantity',
  'secret-field',
  'tool-approval-card',
]);

const INTERACTIVE_APG_RE =
  /\/patterns\/(?:button|toolbar|checkbox|radio|switch|slider|combobox|grid|dialog-modal|alertdialog|breadcrumb|tabs|disclosure|menubar|menu-button|menu|accordion|carousel)\/|^native (?:input|textarea|select|checkbox|file input|buttons|navigation links|link|form|nonmodal popover|disclosure)/;

function isInteractiveContract(contract: ComponentContract, hasCallback: boolean): boolean {
  if (hasCallback) return true;
  if (contract.category === 'Actions') return true;
  return INTERACTIVE_APG_RE.test(contract.apg);
}

/** Convert a kebab-case contract name (`data-table`) into a UAX 31 PascalCase A2UI identifier (`DataTable`). */
export function contractNameToA2uiName(contractName: string): string {
  const parts = contractName
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter((segment) => segment.length > 0);
  if (parts.length === 0) {
    throw new Error(`Invalid empty Fresh-UI contract name "${contractName}".`);
  }
  const pascal = parts.map((segment) => segment[0]!.toUpperCase() + segment.slice(1)).join('');
  if (!UAX31_IDENT_RE.test(pascal)) {
    throw new Error(
      `Fresh-UI contract "${contractName}" produced invalid UAX #31 identifier "${pascal}".`,
    );
  }
  return pascal;
}

function normalizeCompoundPropName(rawName: string): {
  readonly propName: string;
  readonly isCompoundChildList: boolean;
} | null {
  if (rawName.includes('[') || rawName.includes(']')) return null;
  if (/^render[A-Z]/.test(rawName)) return null;
  if (rawName.endsWith('.children')) {
    const prefix = rawName.slice(0, -'.children'.length);
    const camel = prefix[0]!.toLowerCase() + prefix.slice(1);
    return UAX31_IDENT_RE.test(camel) ? { propName: camel, isCompoundChildList: true } : null;
  }
  return UAX31_IDENT_RE.test(rawName) ? { propName: rawName, isCompoundChildList: false } : null;
}

function mapContractPropToA2uiSchema(
  propName: string,
  prop: ContractProp,
  forceChildList: boolean,
): Readonly<Record<string, unknown>> | null {
  const desc = prop.description ? { description: prop.description } : {};
  const def = prop.default !== undefined && prop.default !== null ? { default: prop.default } : {};

  switch (prop.kind) {
    case 'enum':
      return Object.freeze({
        type: 'string',
        ...(prop.values && prop.values.length > 0 ? { enum: Object.freeze([...prop.values]) } : {}),
        allowBinding: false,
        ...def,
        ...desc,
      });
    case 'text':
      return Object.freeze({ type: 'string', allowBinding: true, ...def, ...desc });
    case 'number':
      return Object.freeze({ type: 'number', allowBinding: true, ...def, ...desc });
    case 'boolean':
      return Object.freeze({ type: 'boolean', allowBinding: true, ...def, ...desc });
    case 'collection':
      return Object.freeze({ type: 'array', allowBinding: true, ...desc });
    case 'slot':
      if (forceChildList || MULTI_CHILD_SLOT_NAMES.has(propName)) {
        return Object.freeze({ kind: 'childList', allowBinding: false, ...desc });
      }
      return Object.freeze({ type: 'string', kind: 'child', allowBinding: false, ...desc });
    case 'callback':
      return null;
  }
}

function compileSingleContract(contract: ComponentContract): FreshUiA2uiComponentSchema {
  const a2uiName = contractNameToA2uiName(contract.name);
  const properties: Record<string, Readonly<Record<string, unknown>>> = {};
  const requiredProps: string[] = [];
  let hasCallback = false;

  for (const [rawPropName, prop] of Object.entries(contract.props)) {
    if (prop.kind === 'callback') {
      hasCallback = true;
      continue;
    }
    const normalized = normalizeCompoundPropName(rawPropName);
    if (!normalized || RESERVED_A2UI_WIRE_PROPS.has(normalized.propName)) continue;
    const mapped = mapContractPropToA2uiSchema(
      normalized.propName,
      prop,
      normalized.isCompoundChildList,
    );
    if (!mapped) continue;
    if (!Object.hasOwn(properties, normalized.propName)) {
      properties[normalized.propName] = mapped;
      if (prop.required === true && !normalized.isCompoundChildList) {
        requiredProps.push(normalized.propName);
      }
    }
  }

  // Expose an explicit `label` DynamicString adapter for contracts with a `label` anatomy part
  // that omit both `label` and `children` props (e.g. `Badge`).
  const hasLabelPart = contract.parts.some((p) => p.name === 'label');
  if (
    hasLabelPart && !Object.hasOwn(properties, 'label') && !Object.hasOwn(properties, 'children')
  ) {
    properties.label = Object.freeze({
      type: 'string',
      allowBinding: true,
      description: 'Text content rendered inside the label anatomy part.',
    });
  }

  if (isInteractiveContract(contract, hasCallback) && !Object.hasOwn(properties, 'action')) {
    properties.action = Object.freeze({
      type: 'object',
      kind: 'action',
      allowBinding: false,
      description: 'Declarative A2UI action dispatched on component interaction.',
    });
  }

  properties.weight = Object.freeze({ type: 'number', allowBinding: false });

  return Object.freeze({
    name: a2uiName,
    description: `${contract.name} (${contract.specId}, ${contract.category})`,
    ...(requiredProps.length > 0 ? { requiredProps: Object.freeze(requiredProps) } : {}),
    properties: Object.freeze(properties),
    contractName: contract.name,
    specId: contract.specId,
    category: contract.category,
    tokenRoles: Object.freeze([...contract.tokenRoles]),
    apg: contract.apg,
  });
}

export { composeA2uiCatalogs } from './compose.ts';

function extractInstalledSet(lock: FreshUiLockFilterInput | undefined): ReadonlySet<string> | null {
  if (!lock) return null;
  if (Array.isArray(lock.items)) return new Set(lock.items);
  return new Set(Object.keys(lock.items));
}

/**
 * Compile `packages/fresh-ui/contracts.json` (plus optional `fresh-ui.lock.json` filtering and
 * app-owned contracts) into a deterministic A2UI v1.0 catalog definition. Host registry
 * components require an explicit app-owned adapter and contract.
 */
export function compileFreshUiA2uiCatalog(
  contracts: ComponentContractCatalog | readonly ComponentContract[],
  options: CompileFreshUiA2uiCatalogOptions = {},
): FreshUiA2uiCatalog {
  const baseList = Array.isArray(contracts)
    ? contracts
    : (contracts as ComponentContractCatalog).components;
  const includeUnshipped = options.includeUnshipped === true;
  const installedSet = extractInstalledSet(options.installedLock);
  const includeSet = options.include ? new Set(options.include) : null;
  const excludeSet = options.exclude ? new Set(options.exclude) : null;

  const selected: ComponentContract[] = [];
  for (const contract of baseList) {
    if (HOST_COMPONENTS.has(contract.name)) continue;
    if (!includeUnshipped && !contract.shipped) continue;
    const pascal = contractNameToA2uiName(contract.name);
    if (installedSet && !installedSet.has(contract.name) && !installedSet.has(pascal)) continue;
    if (includeSet && !includeSet.has(contract.name) && !includeSet.has(pascal)) continue;
    if (excludeSet && (excludeSet.has(contract.name) || excludeSet.has(pascal))) continue;
    selected.push(contract);
  }

  const components: Record<string, FreshUiA2uiComponentSchema> = {};
  const register = (contract: ComponentContract, sourceLabel: string): void => {
    const compiled = compileSingleContract(contract);
    if (Object.hasOwn(components, compiled.name)) {
      throw new Error(
        `Duplicate A2UI component "${compiled.name}" while compiling ${sourceLabel} ("${contract.name}").`,
      );
    }
    components[compiled.name] = compiled;
  };

  for (const contract of selected) register(contract, 'fresh-ui contracts');
  for (const appContract of options.appContracts ?? []) register(appContract, 'appContracts');

  return Object.freeze({
    catalogId: options.catalogId ?? FRESH_UI_A2UI_CATALOG_ID,
    title: options.title ?? 'NetScript Fresh-UI A2UI v1.0 Catalog',
    instructions: options.instructions ??
      'NetScript Fresh-UI catalog compiled from packages/fresh-ui/contracts.json. Enum props (variant, emphasis, size, columns, tone, state) require literal values; text/number/boolean/array props accept reactive data bindings.',
    components: Object.freeze(components),
  });
}
