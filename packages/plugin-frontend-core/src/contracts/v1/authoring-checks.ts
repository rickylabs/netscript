/**
 * Field checks for snapshotted authoring data. Every value arrives as `unknown` and is read
 * through own data properties, so a check never trusts a declared type and never runs a getter.
 * Error messages format values with {@linkcode describeValue}, so a hostile value can never
 * break or hijack error reporting. Internal to the package; not part of the published surface.
 *
 * @module
 */

import { ContributionContractError, isContributionId } from '@netscript/devtools-core';
import type { AppContributionBase, FrontendBudgets, FrontendRequires } from './app-family.ts';
import { type DescriptorSchema, INSPECTOR_SECTIONS_TARGET } from './descriptor.ts';
import { assertNoUnredactedMetadataSecrets } from './secrets.ts';
import { isPlainRecord, isPortableJson, isStandardSchema, ownField } from './snapshot.ts';
import { APP_NAV_ZONE_IDS, APP_ZONE_IDS } from './zones.ts';
import {
  assertValidA2uiCatalogUri,
  assertValidMcpAppResourceUri,
} from '../../internal/agent-ui-uris.ts';
import { assertValidMcpAppResourceMeta } from '../../internal/mcp-app-meta.ts';

/**
 * Describe an untrusted value for an error message without converting it: strings are quoted,
 * other primitives are printed, and objects, functions and symbols are named by type. No
 * `toString`, `valueOf` or `Symbol.toPrimitive` ever runs.
 *
 * @param value Any value.
 * @returns A short, safe description.
 */
export function describeValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
    case 'undefined':
      return String(value);
    case 'symbol':
      return 'a symbol';
    case 'function':
      return 'a function';
    default:
      if (value === null) return 'null';
      return Array.isArray(value) ? 'an array' : 'an object';
  }
}

/**
 * A path character a module reference or mount base may not hold: anything outside printable
 * ASCII (control characters, whitespace and every non-ASCII character, so no compatibility form
 * can normalize into a separator or a dot), and `%`, `?`, `#`, `\`, `:`, quotes and backticks.
 */
const FORBIDDEN_PATH_CHARACTER = /[^\x21-\x7e]|[%?#\\:'"`]/;

/** A path segment is non-empty and does not end in `.`, which also excludes `.` and `..`. */
function isSafeSegment(segment: string): boolean {
  return segment.length > 0 && !segment.endsWith('.');
}

/**
 * Report whether a module reference stays inside the plugin package: `./` followed by one or more
 * `/`-separated segments of printable ASCII, with no forbidden character and no segment that is
 * empty or ends in `.`. Fresh route names such as `(group)`, `[id]` and `[...slug]` are accepted.
 * It is stricter than `isSafeExportPath` in `packages/plugin/src/protocol/manifest.ts`, which this
 * package cannot import: it also rejects encodings, query and fragment suffixes, drive colons and
 * non-ASCII forms.
 *
 * @param value An authored module reference.
 * @returns `true` when the reference is a safe package-relative path.
 */
export function isSafeModuleRef(value: unknown): value is `./${string}` {
  if (typeof value !== 'string' || !value.startsWith('./')) return false;
  if (FORBIDDEN_PATH_CHARACTER.test(value)) return false;
  return value.slice(2).split('/').every(isSafeSegment);
}

/**
 * Assert that a module reference is safe.
 *
 * @param value The authored reference.
 * @param subject The contribution the reference belongs to.
 * @param label The field name, named in the error.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function assertSafeModuleRef(value: unknown, subject: string, label: string): void {
  if (!isSafeModuleRef(value)) {
    throw invalid(
      `"${subject}" ${label} must be a package-relative path such as "./frontend/view"`,
      subject,
    );
  }
}

/**
 * Assert that a mount base is absent or a clean absolute path: `/` followed by one or more
 * segments under the module-reference rules, so no `//`, `.`, `..`, empty segment or trailing
 * slash.
 *
 * @param base The snapshotted base.
 * @param pluginKind The plugin the base belongs to.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function assertMountBase(base: unknown, pluginKind: string): asserts base is
  | string
  | undefined {
  if (base === undefined) return;
  if (
    typeof base !== 'string' || !base.startsWith('/') || FORBIDDEN_PATH_CHARACTER.test(base) ||
    !base.slice(1).split('/').every(isSafeSegment)
  ) {
    throw invalid(
      `base ${describeValue(base)} must be an absolute path such as "/workers"`,
      pluginKind,
    );
  }
}

/**
 * Run the kind-specific field checks for one snapshotted contribution.
 *
 * @param contribution The contribution, already checked for its base fields.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function assertKindFields(
  contribution: AppContributionBase & { readonly kind: string },
): void {
  KIND_FIELD_CHECKS.get(contribution.kind)?.(contribution);
}

/**
 * Assert that `requires` is absent or a plain record whose `ports` and `procedures` are absent or
 * lists of non-empty strings.
 *
 * @param requires The snapshotted `requires` value.
 * @param pluginKind The plugin the value belongs to.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function assertRequires(
  requires: unknown,
  pluginKind: string,
): asserts requires is FrontendRequires | undefined {
  if (requires === undefined) return;
  if (!isPlainRecord(requires)) {
    throw invalid(`plugin "${pluginKind}" requires must be an object`, pluginKind);
  }
  for (const label of ['ports', 'procedures']) {
    const names = ownField(requires, label);
    if (names === undefined) continue;
    if (!Array.isArray(names) || !names.every(isNonEmptyString)) {
      throw invalid(
        `plugin "${pluginKind}" requires.${label} must be a list of non-empty names`,
        pluginKind,
      );
    }
  }
}

/**
 * Assert that budgets are absent or a plain record of finite non-negative numbers.
 *
 * @param budgets The snapshotted budgets.
 * @param subject The plugin or contribution the budgets belong to.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function assertBudgets(
  budgets: unknown,
  subject: string,
): asserts budgets is FrontendBudgets | undefined {
  if (budgets === undefined) return;
  if (!isPlainRecord(budgets)) {
    throw invalid('budgets must be an object of named numbers', subject);
  }
  for (const [name, value] of Object.entries(budgets)) {
    if (value !== undefined && !isBudgetNumber(value)) {
      throw invalid(
        `budget "${name}" is ${describeValue(value)}; budgets are finite non-negative numbers`,
        subject,
      );
    }
  }
}

/**
 * Report whether a snapshotted schema is a well-formed Standard Schema, or a portable JSON Schema
 * object. A record that carries `~standard` but is not a well-formed Standard Schema is neither.
 *
 * @param value The snapshotted schema.
 * @param required Whether an absent schema is an error.
 * @returns `true` when the schema is acceptable.
 */
export function isDescriptorSchema(value: unknown, required: boolean): value is DescriptorSchema {
  if (value === undefined) return !required;
  if (isStandardSchema(value)) return true;
  return isPlainRecord(value) && !Object.hasOwn(value, '~standard') && isPortableJson(value);
}

/**
 * Build an `invalid-contribution` error.
 *
 * @param message The error message; format untrusted values with {@linkcode describeValue}.
 * @param subject The contribution or plugin the error names, when known.
 * @returns The error, for the caller to throw.
 */
export function invalid(message: string, subject?: string): ContributionContractError {
  return new ContributionContractError('invalid-contribution', message, subject);
}

type KindFieldCheck = (contribution: AppContributionBase) => void;

const APP_ZONES: ReadonlySet<unknown> = new Set(APP_ZONE_IDS);
const NAV_ZONES: ReadonlySet<unknown> = new Set(APP_NAV_ZONE_IDS);
const DESCRIPTOR_TARGETS: ReadonlySet<unknown> = new Set([
  ...APP_ZONE_IDS,
  INSPECTOR_SECTIONS_TARGET,
]);
const NAV_TARGET_FIELDS: ReadonlyMap<unknown, string> = new Map([
  ['route', 'routeId'],
  ['href', 'href'],
  ['external', 'href'],
]);

/** Kind-specific field checks, keyed by kind. */
const KIND_FIELD_CHECKS: ReadonlyMap<string, KindFieldCheck> = new Map<string, KindFieldCheck>([
  ['route', (route) => {
    const routePattern = ownField(route, 'routePattern');
    if (typeof routePattern !== 'string' || !routePattern.startsWith('/')) {
      throw invalid(`route "${route.id}" needs a routePattern starting with "/"`, route.id);
    }
    assertModuleRefFields(route, { loaderExport: true, viewExport: false });
    assertBudgets(ownField(route, 'budgets'), route.id);
  }],
  ['zone', (zone) => {
    assertMember(zone, 'zone', APP_ZONES, 'an app zone id');
    assertModuleRefFields(zone, { loaderExport: false, viewExport: true });
  }],
  ['island', (island) => {
    assertModuleRefFields(island, { moduleSpec: true });
    const maxJsKb = ownField(island, 'maxJsKb');
    if (maxJsKb !== undefined && !isBudgetNumber(maxJsKb)) {
      throw invalid(
        `island "${island.id}" maxJsKb must be a finite non-negative number`,
        island.id,
      );
    }
  }],
  ['descriptor', (descriptor) => {
    assertMember(descriptor, 'zone', DESCRIPTOR_TARGETS, 'an app zone id or a descriptor target');
    assertDescriptorFields(
      descriptor.id,
      ownField(descriptor, 'schema'),
      ownField(descriptor, 'tabs'),
    );
  }],
  ['nav', (nav) => {
    assertMember(nav, 'zone', NAV_ZONES, 'an app navigation zone id');
    assertNonEmptyField(nav, 'label', nav.id);
    assertNavTarget(nav.id, ownField(nav, 'target'));
  }],
  ['procedure', (procedure) => {
    assertNonEmptyField(procedure, 'procedureId', procedure.id);
    assertNonEmptyField(procedure, 'owningService', procedure.id);
  }],
  ['a2ui-catalog', (catalog) => {
    assertValidA2uiCatalogUri(ownField(catalog, 'catalogUri'), catalog.id);
    assertModuleRefFields(catalog, {
      catalogSchemaExport: true,
      macroExport: false,
      rendererExport: false,
    });
    assertOptionalMetadataRecord(catalog);
    assertNoUnredactedMetadataSecrets(catalog, catalog.id);
  }],
  ['mcp-app-resource', (resource) => {
    assertValidMcpAppResourceUri(ownField(resource, 'resourceUri'), resource.id);
    assertModuleRefFields(resource, { htmlAssetExport: true });
    const htmlAssetExport = ownField(resource, 'htmlAssetExport');
    if (typeof htmlAssetExport === 'string' && /\.html?$/i.test(htmlAssetExport)) {
      throw invalid(
        `"${resource.id}" htmlAssetExport "${htmlAssetExport}" must target a JS/TS module exporting the HTML string as default, not a raw HTML file`,
        resource.id,
      );
    }
    assertValidMcpAppResourceMeta(ownField(resource, '_meta'), resource.id);
    const procedureId = ownField(resource, 'procedureId');
    const owningService = ownField(resource, 'owningService');
    if (procedureId !== undefined && !isNonBlankString(procedureId)) {
      throw invalid(`"${resource.id}" procedureId must be a non-empty string`, resource.id);
    }
    if (owningService !== undefined) {
      if (!isNonBlankString(owningService)) {
        throw invalid(`"${resource.id}" owningService must be a non-empty string`, resource.id);
      }
      if (procedureId === undefined) {
        throw invalid(
          `"${resource.id}" owningService requires procedureId to be specified`,
          resource.id,
        );
      }
    }
    assertOptionalMetadataRecord(resource);
    assertNoUnredactedMetadataSecrets(resource, resource.id);
  }],
]);

function assertOptionalMetadataRecord(contribution: AppContributionBase): void {
  const metadata = ownField(contribution, 'metadata');
  if (metadata !== undefined && !isPlainRecord(metadata)) {
    throw invalid(`"${contribution.id}" metadata must be a plain object`, contribution.id);
  }
}

function assertMember(
  contribution: AppContributionBase,
  field: string,
  members: ReadonlySet<unknown>,
  expected: string,
): void {
  const value = ownField(contribution, field);
  if (!members.has(value)) {
    throw invalid(
      `"${contribution.id}" ${field} ${describeValue(value)} must be ${expected}`,
      contribution.id,
    );
  }
}

function assertNonEmptyField(value: object, field: string, subject: string): void {
  if (!isNonEmptyString(ownField(value, field))) {
    throw invalid(`"${subject}" needs a non-empty ${field}`, subject);
  }
}

function assertNavTarget(navId: string, target: unknown): void {
  const field = isPlainRecord(target) ? NAV_TARGET_FIELDS.get(ownField(target, 'kind')) : undefined;
  if (!isPlainRecord(target) || field === undefined || !isNonEmptyString(ownField(target, field))) {
    throw invalid(
      `nav "${navId}" target must be a route (routeId), href (href) or external (href) target`,
      navId,
    );
  }
}

/**
 * Check the named single module references (`true` marks a required one) and the optional
 * `cssExports` list of one contribution.
 */
function assertModuleRefFields(
  contribution: AppContributionBase,
  fields: Readonly<Record<string, boolean>>,
): void {
  for (const [label, required] of Object.entries(fields)) {
    const ref = ownField(contribution, label);
    if (ref !== undefined || required) assertSafeModuleRef(ref, contribution.id, label);
  }
  const cssExports = ownField(contribution, 'cssExports');
  if (cssExports === undefined) return;
  if (!Array.isArray(cssExports)) {
    throw invalid(`"${contribution.id}" cssExports must be a list`, contribution.id);
  }
  for (const ref of cssExports) assertSafeModuleRef(ref, contribution.id, 'cssExports');
}

function assertDescriptorFields(descriptorId: string, schema: unknown, tabs: unknown): void {
  if (!isDescriptorSchema(schema, true)) {
    throw invalid(
      `descriptor "${descriptorId}" schema must be a Standard Schema or a portable JSON Schema object`,
      descriptorId,
    );
  }
  if (tabs === undefined) return;
  if (!Array.isArray(tabs)) {
    throw invalid(`descriptor "${descriptorId}" tabs must be an array`, descriptorId);
  }
  const tabIds = new Set<string>();
  for (const tab of tabs) {
    const tabId = assertTab(descriptorId, tab);
    if (tabIds.has(tabId)) {
      throw invalid(`descriptor "${descriptorId}" repeats tab id "${tabId}"`, descriptorId);
    }
    tabIds.add(tabId);
  }
}

/** Check one tab and return its id. */
function assertTab(descriptorId: string, tab: unknown): string {
  if (!isPlainRecord(tab)) {
    throw invalid(`descriptor "${descriptorId}" tabs must be objects`, descriptorId);
  }
  const tabId = ownField(tab, 'id');
  if (!isContributionId(tabId)) {
    throw invalid(
      `descriptor "${descriptorId}" tab id ${describeValue(tabId)} must be a lowercase slug`,
      descriptorId,
    );
  }
  assertNonEmptyField(tab, 'title', `${descriptorId}/${tabId}`);
  if (ownField(tab, 'anchor') !== 'inspector/dock/v1') {
    throw invalid(
      `descriptor "${descriptorId}" tab "${tabId}" must anchor to "inspector/dock/v1"`,
      descriptorId,
    );
  }
  assertNonEmptyField(tab, 'procedureId', `${descriptorId}/${tabId}`);
  for (const schema of [ownField(tab, 'inputSchema'), ownField(tab, 'outputSchema')]) {
    if (schema !== undefined && !isDescriptorSchema(schema, false)) {
      throw invalid(
        `descriptor "${descriptorId}" tab "${tabId}" schemas must be Standard Schemas or portable JSON Schema objects`,
        descriptorId,
      );
    }
  }
  return tabId;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isBudgetNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
