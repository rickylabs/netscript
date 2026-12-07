/**
 * Fail-closed validator for MCP App resource `_meta` (`_meta.ui.csp`, `_meta.ui.permissions`,
 * `_meta.ui.prefersBorder`, `_meta.ui.domain`), aligned with `@netscript/contracts/mcp`.
 *
 * @module
 */

import { isPlainRecord } from '../contracts/v1/snapshot.ts';
import {
  describeAgentUiValue,
  hasDisallowedUriChars,
  invalidAgentUi,
  isValidCspOrigin,
} from './agent-ui-uris.ts';

const DISALLOWED_DOMAIN_CHAR_RE = /[\s;,'"<>\\/?#@*`{}]/;

const CSP_KEY_SET: ReadonlySet<string> = new Set([
  'connectDomains',
  'resourceDomains',
  'frameDomains',
  'baseUriDomains',
]);

const PERMISSION_KEY_SET: ReadonlySet<string> = new Set([
  'camera',
  'microphone',
  'geolocation',
  'clipboardWrite',
]);

const UI_META_KEY_SET: ReadonlySet<string> = new Set([
  'csp',
  'permissions',
  'prefersBorder',
  'domain',
]);

function readOwnEnumerableRecord(
  value: unknown,
  label: string,
  subject?: string,
): ReadonlyMap<string, unknown> {
  if (!isPlainRecord(value)) {
    const prefix = subject ? `"${subject}" ` : '';
    throw invalidAgentUi(`${prefix}${label} must be a plain object`, subject);
  }
  const fields = new Map<string, unknown>();
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') {
      const prefix = subject ? `"${subject}" ` : '';
      throw invalidAgentUi(`${prefix}${label} must not contain symbol keys`, subject);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable) {
      const prefix = subject ? `"${subject}" ` : '';
      throw invalidAgentUi(`${prefix}${label}.${key} must be an enumerable data property`, subject);
    }
    fields.set(key, descriptor.value);
  }
  return fields;
}

/**
 * Validate an MCP App resource's optional `_meta` block (`_meta.ui.csp`, `_meta.ui.permissions`,
 * `_meta.ui.prefersBorder`, `_meta.ui.domain`) fail-closed against disallowed CSP domains,
 * wildcards, and schemes, and unknown or malformed permissions.
 *
 * Aligned with `@netscript/contracts/mcp` (`defineMcpUiResource` and `assertValidCspOrigin`);
 * runtime sandbox hosts additionally intersect declared allowlists against host/proxy/loopback
 * deployment origins.
 *
 * @param meta Candidate `_meta` object (or `undefined`).
 * @param subject Contribution or plugin identifier named in errors.
 * @throws {ContributionContractError} With code `'invalid-contribution'` on any invalid field.
 * @example Validate MCP App resource `_meta`
 * ```ts
 * import { assertValidMcpAppResourceMeta } from '@netscript/plugin-frontend-core';
 *
 * assertValidMcpAppResourceMeta(
 *   { ui: { csp: { connectDomains: ['https://api.example.com'] }, permissions: { clipboardWrite: {} } } },
 *   'whiteboard',
 * );
 * ```
 */
export function assertValidMcpAppResourceMeta(meta: unknown, subject?: string): void {
  if (meta === undefined) return;
  const prefix = subject ? `"${subject}" ` : '';
  const metaFields = readOwnEnumerableRecord(meta, '_meta', subject);
  for (const key of metaFields.keys()) {
    if (key !== 'ui') {
      throw invalidAgentUi(
        `${prefix}unknown _meta key "${key}"; only "ui" is permitted on mcp-app-resource _meta`,
        subject,
      );
    }
  }
  const ui = metaFields.get('ui');
  if (ui === undefined) return;

  const uiFields = readOwnEnumerableRecord(ui, '_meta.ui', subject);
  for (const key of uiFields.keys()) {
    if (!UI_META_KEY_SET.has(key)) {
      throw invalidAgentUi(
        `${prefix}unknown _meta.ui key "${key}"; expected one of: csp, permissions, prefersBorder, domain`,
        subject,
      );
    }
  }

  const csp = uiFields.get('csp');
  if (csp !== undefined) assertValidMcpAppCsp(csp, subject);

  const permissions = uiFields.get('permissions');
  if (permissions !== undefined) assertValidMcpAppPermissions(permissions, subject);

  const prefersBorder = uiFields.get('prefersBorder');
  if (prefersBorder !== undefined && typeof prefersBorder !== 'boolean') {
    throw invalidAgentUi(`${prefix}_meta.ui.prefersBorder must be a boolean`, subject);
  }

  const domain = uiFields.get('domain');
  if (domain !== undefined) {
    if (
      typeof domain !== 'string' ||
      domain.trim().length === 0 ||
      domain.trim() !== domain ||
      hasDisallowedUriChars(domain) ||
      DISALLOWED_DOMAIN_CHAR_RE.test(domain)
    ) {
      throw invalidAgentUi(
        `${prefix}_meta.ui.domain ${
          describeAgentUiValue(domain)
        } must be a non-empty hostname without whitespace or delimiters`,
        subject,
      );
    }
  }
}

function assertValidMcpAppCsp(csp: unknown, subject?: string): void {
  const prefix = subject ? `"${subject}" ` : '';
  const cspFields = readOwnEnumerableRecord(csp, '_meta.ui.csp', subject);
  for (const [key, entries] of cspFields.entries()) {
    if (!CSP_KEY_SET.has(key)) {
      throw invalidAgentUi(
        `${prefix}unknown _meta.ui.csp key "${key}"; expected one of: connectDomains, resourceDomains, frameDomains, baseUriDomains`,
        subject,
      );
    }
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) {
      throw invalidAgentUi(
        `${prefix}_meta.ui.csp.${key} must be an array of origin strings`,
        subject,
      );
    }
    for (const entry of entries) {
      if (!isValidCspOrigin(entry)) {
        throw invalidAgentUi(
          `${prefix}_meta.ui.csp.${key} contains disallowed CSP origin ${
            describeAgentUiValue(entry)
          }`,
          subject,
        );
      }
    }
  }
}

function assertValidMcpAppPermissions(permissions: unknown, subject?: string): void {
  const prefix = subject ? `"${subject}" ` : '';
  const permFields = readOwnEnumerableRecord(permissions, '_meta.ui.permissions', subject);
  for (const [key, val] of permFields.entries()) {
    if (!PERMISSION_KEY_SET.has(key)) {
      throw invalidAgentUi(
        `${prefix}unknown or disallowed _meta.ui.permissions key "${key}"; expected one of: camera, microphone, geolocation, clipboardWrite`,
        subject,
      );
    }
    if (val === undefined || typeof val === 'boolean') continue;
    if (isPlainRecord(val) && Reflect.ownKeys(val).length === 0) continue;
    throw invalidAgentUi(
      `${prefix}_meta.ui.permissions.${key} must be a boolean or an empty object {}`,
      subject,
    );
  }
}
