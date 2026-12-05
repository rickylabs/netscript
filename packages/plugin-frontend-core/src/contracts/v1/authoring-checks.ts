/**
 * Field checks for snapshotted authoring data. Every value arrives as `unknown` and is read
 * through own data properties, so a check never trusts a declared type and never runs a getter.
 * Internal to the package; not part of the published surface.
 *
 * @module
 */

import { ContributionContractError, isContributionId } from '@netscript/devtools-core';
import type { AppContributionBase, FrontendBudgets, FrontendRequires } from './app-family.ts';
import type { DescriptorSchema } from './descriptor.ts';
import { isPortableJson, isStandardSchema } from './snapshot.ts';

/** Percent-encoded `.`, `/` and `\`, which could hide a traversal from a later decoder. */
const ENCODED_PATH_CHARACTER = /%(?:2e|2f|5c)/i;

/**
 * Report whether a module reference stays inside the plugin package: a `./`-prefixed relative
 * path with at least one segment, no empty, `.` or `..` segment, no `\` or NUL, and no
 * percent-encoded path character. This mirrors `isSafeExportPath` in
 * `packages/plugin/src/protocol/manifest.ts`, which this package cannot import, and adds the
 * encoded-character rule.
 *
 * @param value An authored module reference.
 * @returns `true` when the reference is a safe package-relative path.
 */
export function isSafeModuleRef(value: unknown): value is `./${string}` {
  if (typeof value !== 'string' || !value.startsWith('./')) return false;
  if (value.includes('\\') || value.includes('\0') || ENCODED_PATH_CHARACTER.test(value)) {
    return false;
  }
  const segments = value.slice(2).split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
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
 * Read an own data field. Snapshots hold data properties only, so no getter can run.
 *
 * @param value The object to read.
 * @param name The field name.
 * @returns The field's value, or `undefined` when it is absent or an accessor.
 */
export function ownField(value: object, name: string): unknown {
  return Object.getOwnPropertyDescriptor(value, name)?.value;
}

/**
 * Report whether a value is a plain record: a non-array object whose prototype is
 * `Object.prototype` or `null`.
 *
 * @param value The value to test.
 * @returns `true` for a plain record.
 */
export function isPlainRecord(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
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
        `budget "${name}" is ${String(value)}; budgets are finite non-negative numbers`,
        subject,
      );
    }
  }
}

/**
 * Build an `invalid-contribution` error.
 *
 * @param message The error message.
 * @param subject The contribution or plugin the error names.
 * @returns The error, for the caller to throw.
 */
export function invalid(message: string, subject: string): ContributionContractError {
  return new ContributionContractError('invalid-contribution', message, subject);
}

type KindFieldCheck = (contribution: AppContributionBase) => void;

/** Kind-specific field checks, keyed by kind; kinds without extra fields have no entry. */
const KIND_FIELD_CHECKS: ReadonlyMap<string, KindFieldCheck> = new Map<string, KindFieldCheck>([
  ['route', (route) => {
    assertModuleRefFields(route, { loaderExport: true, viewExport: false });
    assertBudgets(ownField(route, 'budgets'), route.id);
  }],
  ['zone', (zone) => assertModuleRefFields(zone, { loaderExport: false, viewExport: true })],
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
  ['descriptor', (descriptor) =>
    assertDescriptorFields(
      descriptor.id,
      ownField(descriptor, 'schema'),
      ownField(descriptor, 'tabs'),
    )],
]);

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
  if (typeof tab !== 'object' || tab === null) {
    throw invalid(`descriptor "${descriptorId}" tabs must be objects`, descriptorId);
  }
  const tabId = ownField(tab, 'id');
  if (!isContributionId(tabId)) {
    throw invalid(
      `descriptor "${descriptorId}" tab id "${String(tabId)}" must be a lowercase slug`,
      descriptorId,
    );
  }
  if (ownField(tab, 'anchor') !== 'inspector/dock/v1') {
    throw invalid(
      `descriptor "${descriptorId}" tab "${tabId}" must anchor to "inspector/dock/v1"`,
      descriptorId,
    );
  }
  if (!isNonEmptyString(ownField(tab, 'procedureId'))) {
    throw invalid(`descriptor "${descriptorId}" tab "${tabId}" needs a procedureId`, descriptorId);
  }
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

/**
 * A snapshotted schema is a well-formed Standard Schema, or a portable JSON Schema object. The
 * Standard Schema discriminator is validated on its own terms; the JSON branch never sees one.
 */
function isDescriptorSchema(value: unknown, required: boolean): value is DescriptorSchema {
  if (value === undefined) return !required;
  if ((typeof value === 'object' || typeof value === 'function') && value !== null) {
    if ('~standard' in value) return isStandardSchema(value);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return isPortableJson(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isBudgetNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
