/**
 * Parsing and validation helpers for DevTools contributions and procedures.
 *
 * @module
 */

import {
  assertContributionKey,
  assertContributionOrder,
  ContributionContractError,
  type ContributionIdentity,
  DEVTOOLS_KINDS,
  type DevToolsKind,
  type DevToolsProcedureReference,
  type findIdentityCollisions,
} from '@netscript/devtools-core';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { AttributedMissingExport, LoadedPluginEnvelopes } from '../replace-set/contracts.ts';
import { resolvePluginSubpathSpecifier } from '../replace-set/subpath-resolver.ts';
import { compareCodeUnits, isPlainRecord } from '../replace-set/replace-set-fs.ts';
import { DEFAULT_DEVTOOLS_ROUTE_BASE, DevToolsEmissionError } from './contracts.ts';

export { compareCodeUnits, isPlainRecord };

const DEVTOOLS_KIND_SET: ReadonlySet<string> = new Set(DEVTOOLS_KINDS);

/** Parsed base fields of one raw DevTools contribution item. */
export interface ParsedDevToolsBase {
  readonly id: string;
  readonly apiMajor: number;
  readonly kind: DevToolsKind;
  readonly zone: string;
  readonly title: string;
  readonly description?: string;
  readonly icon?: string;
  readonly order?: number;
  readonly rawOrder: unknown;
}

/** Parse and validate base fields of a raw DevTools contribution object. */
export function parseDevToolsBase(
  rawItem: unknown,
  identity: ContributionIdentity,
): ParsedDevToolsBase {
  if (!isPlainRecord(rawItem)) {
    throw new DevToolsEmissionError(
      'invalid-contribution',
      `Installation "${identity.installationId}" contains a non-object DevTools contribution.`,
      undefined,
      { installationIds: [identity.installationId] },
    );
  }
  const kindRaw = rawItem.kind ?? 'panel';
  if (typeof kindRaw !== 'string' || !DEVTOOLS_KIND_SET.has(kindRaw)) {
    throw new DevToolsEmissionError(
      'invalid-contribution',
      `Installation "${identity.installationId}" declares unknown DevTools kind ${
        JSON.stringify(kindRaw)
      }.`,
      undefined,
      { installationIds: [identity.installationId] },
    );
  }
  try {
    assertContributionKey({
      id: rawItem.id as string,
      apiMajor: rawItem.apiMajor as number,
    });
  } catch (error) {
    if (error instanceof ContributionContractError) {
      throw new DevToolsEmissionError(
        'invalid-contribution',
        `Installation "${identity.installationId}": ${error.message}`,
        error,
        { installationIds: [identity.installationId] },
      );
    }
    throw error;
  }
  const fqId = `${identity.mountId}/${String(rawItem.id)}/v${String(rawItem.apiMajor)}`;
  if (typeof rawItem.title !== 'string' || rawItem.title.length === 0) {
    throw new DevToolsEmissionError(
      'invalid-contribution',
      `DevTools contribution "${fqId}" requires a non-empty title.`,
      undefined,
      { installationIds: [identity.installationId], fullyQualifiedId: fqId },
    );
  }
  if (typeof rawItem.zone !== 'string' || rawItem.zone.length === 0) {
    throw new DevToolsEmissionError(
      'invalid-contribution',
      `DevTools contribution "${fqId}" requires a target zone.`,
      undefined,
      { installationIds: [identity.installationId], fullyQualifiedId: fqId },
    );
  }
  return {
    id: rawItem.id as string,
    apiMajor: rawItem.apiMajor as number,
    kind: kindRaw as DevToolsKind,
    zone: rawItem.zone,
    title: rawItem.title,
    description: readOptionalString(rawItem, 'description'),
    icon: readOptionalString(rawItem, 'icon'),
    order: typeof rawItem.order === 'number' ? rawItem.order : undefined,
    rawOrder: rawItem.order,
  };
}

/** Enforce L6 (RFC 0005 §6): out-of-range `order` is a generate-time error, never clamped. */
export function assertDevToolsOrder(
  rawOrder: unknown,
  subject: string,
  installationId?: string,
): void {
  if (rawOrder === undefined) return;
  try {
    if (isPlainRecord(rawOrder) && typeof rawOrder.__nsNonFiniteNumber === 'string') {
      throw new ContributionContractError(
        'order-out-of-range',
        `${subject} declares non-finite order ${rawOrder.__nsNonFiniteNumber}; order must be an integer in [-100, 100]`,
        subject,
      );
    }
    assertContributionOrder(rawOrder as number, subject);
  } catch (error) {
    if (error instanceof ContributionContractError) {
      throw new DevToolsEmissionError(
        'order-out-of-range',
        error.message,
        error,
        {
          ...(installationId ? { installationIds: [installationId] } : {}),
          fullyQualifiedId: subject,
        },
      );
    }
    throw error;
  }
}

/** Validate one static DevTools read-procedure reference. */
export function parseDevToolsProcedure(
  raw: unknown,
  identity: ContributionIdentity,
): DevToolsProcedureReference {
  const attribution = { installationIds: [identity.installationId] } as const;
  if (!isPlainRecord(raw)) {
    throw new DevToolsEmissionError(
      'invalid-procedure',
      `DevTools installation "${identity.mountId}" declares a non-object procedure reference.`,
      undefined,
      attribution,
    );
  }
  const protocol = raw.protocol;
  if (
    !isPlainRecord(protocol) ||
    protocol.family !== 'netscript.devtools-data' ||
    protocol.major !== 1
  ) {
    throw new DevToolsEmissionError(
      'invalid-procedure',
      `DevTools installation "${identity.mountId}" procedure requires protocol { family: "netscript.devtools-data", major: 1 }.`,
      undefined,
      attribution,
    );
  }
  const id = raw.id;
  const module = raw.module;
  const exportName = raw.export;
  const kind = raw.kind;
  if (typeof id !== 'string' || !id.includes(':')) {
    throw new DevToolsEmissionError(
      'invalid-procedure',
      `DevTools installation "${identity.mountId}" procedure id must use "<namespace>:<name>" format.`,
      undefined,
      attribution,
    );
  }
  const namespace = id.slice(0, id.indexOf(':'));
  if (namespace !== identity.mountId && namespace !== identity.pluginKind) {
    throw new DevToolsEmissionError(
      'invalid-procedure',
      `DevTools procedure "${id}" namespace "${namespace}" must match mountId "${identity.mountId}" or pluginKind "${identity.pluginKind}".`,
      undefined,
      attribution,
    );
  }
  if (kind !== 'read') {
    throw new DevToolsEmissionError(
      'invalid-procedure',
      `DevTools procedure "${id}" declares kind ${
        JSON.stringify(kind)
      }; DevTools v1 serves "read" procedures only.`,
      undefined,
      attribution,
    );
  }
  if (
    typeof module !== 'string' || module.length === 0 ||
    typeof exportName !== 'string' || exportName.length === 0
  ) {
    throw new DevToolsEmissionError(
      'invalid-procedure',
      `DevTools procedure "${id}" requires non-empty module and export.`,
      undefined,
      attribution,
    );
  }
  return {
    protocol: { family: 'netscript.devtools-data', major: 1 },
    id: id as DevToolsProcedureReference['id'],
    module,
    export: exportName,
    kind: 'read',
  };
}

/** Resolve one DevTools module reference through the shared containment-enforced resolver. */
export async function resolveDevToolsSubpath(
  plugin: LoadedPluginEnvelopes,
  moduleRef: string,
  subject: string,
  fs: FileSystemPort,
  missingExports?: AttributedMissingExport[],
): Promise<string | undefined> {
  const resolved = await resolvePluginSubpathSpecifier(plugin.declared, moduleRef, fs);
  if (!resolved.ok) {
    if (missingExports) {
      missingExports.push({
        installationId: plugin.identity.installationId,
        mountId: plugin.identity.mountId,
        packageName: plugin.identity.packageName,
        fullyQualifiedId: subject,
        moduleRef,
        message: resolved.message,
      });
      return undefined;
    }
    throw new DevToolsEmissionError(
      'missing-export',
      `DevTools contribution "${subject}": ${resolved.message}`,
      undefined,
      {
        installationIds: [plugin.identity.installationId],
        fullyQualifiedId: subject,
        module: moduleRef,
      },
    );
  }
  return resolved.specifier;
}

/** Normalize the forced DevTools host base (defaults to `'/_devtools'`). */
export function normalizeDevToolsBase(base: string | undefined): string {
  const value = (base ?? DEFAULT_DEVTOOLS_ROUTE_BASE).replace(/\/+$/, '');
  return value.startsWith('/') && value.length > 1 ? value : DEFAULT_DEVTOOLS_ROUTE_BASE;
}

/** Namespace every DevTools route under `<devtoolsBase>/p/<mountId>/...` (RFC 0005 §6). */
export function buildForcedDevToolsRoute(
  devtoolsBase: string,
  mountId: string,
  suffix: string,
): string {
  const clean = suffix === '/' ? '' : `/${suffix.replace(/^\/+|\/+$/g, '')}`;
  return `${devtoolsBase}/p/${mountId}${clean}`;
}

/** Read an optional non-empty string property from a plain record. */
export function readOptionalString(
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Extract non-empty strings from an unknown array value. */
export function readStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

/** Format an identity collision from `@netscript/devtools-core`. */
export function formatDevToolsCollision(
  collision: ReturnType<typeof findIdentityCollisions>[number],
): string {
  if (collision.kind === 'duplicate-mount-id') {
    return `duplicate mountId "${collision.mountId}" claimed by [${
      collision.installationIds.join(', ')
    }]`;
  }
  if (collision.kind === 'duplicate-contribution-id') {
    return `duplicate contribution id "${collision.id}" in (${collision.installationId}, ${collision.family})`;
  }
  return `conflicting installation "${collision.installationId}"`;
}
