/**
 * Fail-closed URI collision detection, HTML asset module extension policy, hardened portable
 * metadata canonicalization, and deterministic sorting for `a2ui-catalog` & `mcp-app-resource`.
 *
 * @module
 */

import {
  type ContributionIdentity,
  isRedactedSecretHandle,
  snapshotRedactedSecretHandle,
} from '@netscript/plugin-frontend-core';
import { compareCodeUnits, isPlainRecord } from '../replace-set/replace-set-fs.ts';
import { type AttributedContributionDiagnosis, FrontendEmissionError } from './contracts.ts';
import { type AppPlanAccumulator, recordAppLoadFailure } from './resolve-frontend-items.ts';

const ALLOWED_HTML_ASSET_MODULE_EXT_RE = /\.(?:ts|mts|tsx|js|mjs|jsx)$/i;

/** One validated `catalogUri` or `resourceUri` claim recorded for cross-mount collision checks. */
export interface AgentUiUriClaim {
  readonly kind: 'a2ui-catalog' | 'mcp-app-resource';
  readonly uri: string;
  readonly normalizedKey: string;
  readonly identity: ContributionIdentity;
  readonly fullyQualifiedId: string;
}

/** Normalize a validated `a2ui://`, `https://`, or `ui://` URI for collision detection. */
export function normalizeAgentUiUriKey(uri: string): string {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) return uri;
  const pathStart = uri.indexOf('/', schemeEnd + 3);
  if (pathStart === -1) return uri.toLowerCase();
  return `${uri.slice(0, pathStart).toLowerCase()}${uri.slice(pathStart)}`;
}

/**
 * Enforce global uniqueness of `catalogUri` (across `a2ui-catalog`) and `resourceUri` (across
 * `mcp-app-resource`) across all installed frontend mounts. Throws `FrontendEmissionError`
 * (`'uri-collision'`) in emit mode, or quarantines every colliding participant with a
 * `load-failure` diagnosis in diagnose mode.
 */
export function checkAgentUiUriCollisions(acc: AppPlanAccumulator, diagnoseMode: boolean): void {
  const groups = new Map<string, AgentUiUriClaim[]>();
  for (const claim of acc.agentUiUriClaims) {
    const key = `${claim.kind}\0${claim.normalizedKey}`;
    const list = groups.get(key) ?? [];
    list.push(claim);
    groups.set(key, list);
  }
  const collidingKeys = [...groups.entries()]
    .filter(([, claims]) => claims.length > 1)
    .sort(([a], [b]) => compareCodeUnits(a, b));
  if (collidingKeys.length === 0) return;

  const collisionSet = new Set<string>();
  const messages: string[] = [];

  for (const [groupKey, rawClaims] of collidingKeys) {
    collisionSet.add(groupKey);
    const claims = [...rawClaims].sort((left, right) =>
      compareCodeUnits(left.fullyQualifiedId, right.fullyQualifiedId) ||
      compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
      compareCodeUnits(left.identity.installationId, right.identity.installationId)
    );
    const first = claims[0]!;
    const field = first.kind === 'a2ui-catalog' ? 'catalogUri' : 'resourceUri';
    const mountsByPackage = new Map<string, Set<string>>();
    for (const claim of claims) {
      const mounts = mountsByPackage.get(claim.identity.packageName) ?? new Set<string>();
      mounts.add(claim.identity.mountId);
      mountsByPackage.set(claim.identity.packageName, mounts);
    }
    const multiMountPackages = [...mountsByPackage.entries()]
      .filter(([, mounts]) => mounts.size > 1)
      .map(([pkg]) => pkg)
      .sort(compareCodeUnits);
    const conflictingIds = claims.map((claim) => claim.fullyQualifiedId).join(', ');
    const remediation = multiMountPackages.length > 0
      ? ` Package(s) ${
        multiMountPackages.map((pkg) => `"${pkg}"`).join(', ')
      } are installed under multiple mounts claiming the same static ${field}; parameterize or assign distinct URIs per mount.`
      : '';
    const message =
      `Duplicate ${field} "${first.uri}" claimed by ${conflictingIds}; ${field} values must be globally unique across installed frontend mounts.${remediation}`;
    messages.push(message);
    if (diagnoseMode) {
      for (const claim of claims) {
        recordAppLoadFailure(acc.diagnoses, claim.identity, claim.fullyQualifiedId, message);
      }
    }
  }

  if (!diagnoseMode) {
    throw new FrontendEmissionError(
      'uri-collision',
      `Frontend URI collision(s): ${messages.join(' ')}`,
    );
  }

  filterInPlace(
    acc.a2uiCatalogs,
    (entry) =>
      !collisionSet.has(`a2ui-catalog\0${normalizeAgentUiUriKey(entry.contribution.catalogUri)}`),
  );
  filterInPlace(
    acc.mcpAppResources,
    (entry) =>
      !collisionSet.has(
        `mcp-app-resource\0${normalizeAgentUiUriKey(entry.contribution.resourceUri)}`,
      ),
  );
}

/**
 * Assert fail-closed that a resolved `htmlAssetExport` specifier targets a JS/TS module
 * (`.ts`, `.mts`, `.tsx`, `.js`, `.mjs`, `.jsx`) rather than a raw `.html`/`.htm` or other
 * non-module asset file.
 */
export function assertValidHtmlAssetModuleSpecifier(
  specifier: string,
  moduleRef: unknown,
  fqId: string,
): void {
  const clean = specifier.split(/[?#]/, 1)[0] ?? specifier;
  const reject = (): never => {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${fqId}" htmlAssetExport ${
        JSON.stringify(moduleRef)
      } resolved to "${specifier}", which is not a JS/TS module (.ts, .mts, .tsx, .js, .mjs, .jsx); htmlAssetExport must target a JS/TS module whose default export is the HTML string.`,
    );
  };
  if (clean.startsWith('file://')) {
    if (!ALLOWED_HTML_ASSET_MODULE_EXT_RE.test(clean)) reject();
    return;
  }
  if (clean.startsWith('jsr:')) {
    const parts = clean.slice('jsr:'.length).split('/');
    if (parts.length > 2) {
      const last = parts[parts.length - 1] ?? '';
      if (last.includes('.') && !ALLOWED_HTML_ASSET_MODULE_EXT_RE.test(last)) reject();
    }
    return;
  }
  const lastSlash = clean.lastIndexOf('/');
  const lastSegment = lastSlash === -1 ? clean : clean.slice(lastSlash + 1);
  if (lastSegment.includes('.') && !ALLOWED_HTML_ASSET_MODULE_EXT_RE.test(lastSegment)) reject();
}

/**
 * Recursively canonicalize and freeze a portable metadata/meta record with sorted keys and
 * fresh `RedactedSecretHandle` snapshots, failing closed on cycles, functions, symbols, bigints,
 * non-finite numbers, sparse arrays, non-plain objects, accessors, and custom `toJSON` hooks.
 */
export function canonicalizePortableRecord(
  record: Readonly<Record<string, unknown>>,
  fqId: string,
  ancestors: WeakSet<object> = new WeakSet(),
): Readonly<Record<string, unknown>> {
  if (ancestors.has(record)) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${fqId}" metadata must not contain circular references.`,
    );
  }
  ancestors.add(record);
  try {
    const stringKeys: string[] = [];
    for (const key of Reflect.ownKeys(record)) {
      if (typeof key !== 'string') {
        throw new FrontendEmissionError(
          'invalid-contribution',
          `Contribution "${fqId}" metadata must not contain symbol keys.`,
        );
      }
      if (key === 'toJSON') {
        throw new FrontendEmissionError(
          'invalid-contribution',
          `Contribution "${fqId}" metadata must not define a custom "toJSON" property.`,
        );
      }
      const desc = Object.getOwnPropertyDescriptor(record, key);
      if (desc === undefined || !('value' in desc) || !desc.enumerable) {
        throw new FrontendEmissionError(
          'invalid-contribution',
          `Contribution "${fqId}" metadata properties must be enumerable data properties.`,
        );
      }
      stringKeys.push(key);
    }
    const out: Record<string, unknown> = {};
    for (const key of stringKeys.sort(compareCodeUnits)) {
      const desc = Object.getOwnPropertyDescriptor(record, key)!;
      if (desc.value === undefined) continue;
      Object.defineProperty(out, key, {
        value: canonicalizePortableValue(desc.value, ancestors, fqId),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return Object.freeze(out);
  } finally {
    ancestors.delete(record);
  }
}

function canonicalizePortableValue(
  value: unknown,
  ancestors: WeakSet<object>,
  fqId: string,
): unknown {
  if (
    value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new FrontendEmissionError(
        'invalid-contribution',
        `Contribution "${fqId}" metadata contains a non-finite number.`,
      );
    }
    return value;
  }
  if (typeof value !== 'object') {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${fqId}" metadata contains a non-portable ${typeof value} value.`,
    );
  }
  if (ancestors.has(value)) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${fqId}" metadata must not contain circular references.`,
    );
  }
  if (isRedactedSecretHandle(value)) return snapshotRedactedSecretHandle(value);
  if (Array.isArray(value)) {
    ancestors.add(value);
    try {
      const out: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        if (!Object.hasOwn(value, i)) {
          throw new FrontendEmissionError(
            'invalid-contribution',
            `Contribution "${fqId}" metadata must not contain sparse arrays.`,
          );
        }
        const desc = Object.getOwnPropertyDescriptor(value, i);
        if (desc === undefined || !('value' in desc)) {
          throw new FrontendEmissionError(
            'invalid-contribution',
            `Contribution "${fqId}" metadata array elements must be data properties.`,
          );
        }
        out.push(canonicalizePortableValue(desc.value, ancestors, fqId));
      }
      return Object.freeze(out);
    } finally {
      ancestors.delete(value);
    }
  }
  if (!isPlainRecord(value)) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Contribution "${fqId}" metadata must contain only plain portable JSON values or exact RedactedSecretHandle objects.`,
    );
  }
  return canonicalizePortableRecord(value, fqId, ancestors);
}

function filterInPlace<T>(items: T[], keep: (item: T) => boolean): void {
  let write = 0;
  for (const item of items) {
    if (keep(item)) items[write++] = item;
  }
  items.length = write;
}

/** Order non-zone contributions deterministically by `order`, `mountId`, `id`, and `apiMajor`. */
export function compareAppEntriesByOrderAndIdentity(
  left: {
    readonly identity: ContributionIdentity;
    readonly contribution: {
      readonly id: string;
      readonly apiMajor: number;
      readonly order?: number;
    };
  },
  right: {
    readonly identity: ContributionIdentity;
    readonly contribution: {
      readonly id: string;
      readonly apiMajor: number;
      readonly order?: number;
    };
  },
): number {
  return (left.contribution.order ?? 0) - (right.contribution.order ?? 0) ||
    compareCodeUnits(left.identity.mountId, right.identity.mountId) ||
    compareCodeUnits(left.contribution.id, right.contribution.id) ||
    left.contribution.apiMajor - right.contribution.apiMajor;
}

/** Deterministically sort attributed `app` diagnoses by mount, contribution, state, and message. */
export function sortAppDiagnoses(
  diagnoses: readonly AttributedContributionDiagnosis[],
): readonly AttributedContributionDiagnosis[] {
  return [...diagnoses].sort((left, right) =>
    compareCodeUnits(left.mountId, right.mountId) ||
    compareCodeUnits(left.fullyQualifiedId ?? '', right.fullyQualifiedId ?? '') ||
    compareCodeUnits(left.diagnosis.state, right.diagnosis.state) ||
    compareCodeUnits(
      left.diagnosis.state === 'load-failure' ? left.diagnosis.message : '',
      right.diagnosis.state === 'load-failure' ? right.diagnosis.message : '',
    )
  );
}
