/**
 * Browser-safe MCP Apps (`ui://`, `text/html;profile=mcp-app`) and A2UI-over-MCP (`a2ui://`,
 * `application/a2ui+json`) resource descriptor builders and pure validators.
 *
 * Security and rendering fields (`csp`, `permissions`, `prefersBorder`, `domain`) live exclusively
 * on resource-level `_meta.ui` rather than tool metadata.
 */

const MCP_UI_MIME_TYPE = 'text/html;profile=mcp-app' as const;
const A2UI_MIME_TYPE = 'application/a2ui+json' as const;
const WHITESPACE_CHAR = /\s/;

function hasDisallowedUriChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return WHITESPACE_CHAR.test(value);
}

const CSP_KEYS = ['connectDomains', 'resourceDomains', 'frameDomains', 'baseUriDomains'] as const;
const PERMISSION_KEYS = ['camera', 'microphone', 'geolocation', 'clipboardWrite'] as const;

/**
 * Content Security Policy origin allowlists declared on a `ui://` resource's `_meta.ui.csp`.
 *
 * @example
 * ```ts
 * const csp: NetScriptMcpUiResourceCsp = {
 *   connectDomains: ['https://api.example.com'],
 *   resourceDomains: ['https://cdn.example.com'],
 * };
 * ```
 */
export interface NetScriptMcpUiResourceCsp {
  /** Origins allowed for `connect-src` (`fetch`, XHR, WebSocket). */
  readonly connectDomains?: readonly string[];
  /** Origins allowed for static resources (`script-src`, `style-src`, `img-src`, `font-src`, `media-src`). */
  readonly resourceDomains?: readonly string[];
  /** Origins allowed for nested iframes (`frame-src`). */
  readonly frameDomains?: readonly string[];
  /** Origins allowed for document `base-uri`. */
  readonly baseUriDomains?: readonly string[];
}

/**
 * Wire-format sandbox permissions declared on a `ui://` resource's `_meta.ui.permissions`.
 *
 * Each requested capability lowers to an empty object `{}` matching the MCP Apps wire protocol.
 *
 * @example
 * ```ts
 * const permissions: NetScriptMcpUiResourcePermissions = {
 *   clipboardWrite: {},
 * };
 * ```
 */
export interface NetScriptMcpUiResourcePermissions {
  /** Request `camera` Permission Policy delegation. */
  readonly camera?: Readonly<Record<string, never>>;
  /** Request `microphone` Permission Policy delegation. */
  readonly microphone?: Readonly<Record<string, never>>;
  /** Request `geolocation` Permission Policy delegation. */
  readonly geolocation?: Readonly<Record<string, never>>;
  /** Request `clipboard-write` Permission Policy delegation. */
  readonly clipboardWrite?: Readonly<Record<string, never>>;
}

/**
 * Resource-level `_meta.ui` security and rendering metadata emitted by `defineMcpUiResource`.
 *
 * @example
 * ```ts
 * const meta: NetScriptMcpUiResourceMeta = {
 *   csp: { connectDomains: ['https://api.example.com'] },
 *   permissions: { clipboardWrite: {} },
 *   prefersBorder: true,
 * };
 * ```
 */
export interface NetScriptMcpUiResourceMeta {
  /** Per-resource CSP origin allowlists. */
  readonly csp?: NetScriptMcpUiResourceCsp;
  /** Per-resource browser capability permissions in canonical wire `{}` form. */
  readonly permissions?: NetScriptMcpUiResourcePermissions;
  /** Visual preference requesting a host-drawn container border. */
  readonly prefersBorder?: boolean;
  /** Optional dedicated sandbox origin domain hint. */
  readonly domain?: string;
}

/**
 * Input options accepted by {@linkcode defineMcpUiResource}.
 *
 * @example
 * ```ts
 * const input: NetScriptMcpUiResourceInput = {
 *   uri: 'ui://acme-whiteboard/editor',
 *   title: 'Interactive Diagram Editor',
 *   csp: { connectDomains: ['https://assets.example.com'] },
 *   permissions: { clipboardWrite: true },
 * };
 * ```
 */
export interface NetScriptMcpUiResourceInput {
  /** Canonical `ui://` resource URI. */
  readonly uri: string;
  /** Optional human-readable resource title. */
  readonly title?: string;
  /** Optional resource description shown to MCP clients. */
  readonly description?: string;
  /** Optional per-resource CSP origin allowlists lowered to `_meta.ui.csp`. */
  readonly csp?: NetScriptMcpUiResourceCsp;
  /** Optional per-resource browser capability permissions (`true` or `{}` lowers to wire `{}`). */
  readonly permissions?: {
    /** Delegate `camera` permission when `true` or `{}`. */
    readonly camera?: boolean | Readonly<Record<string, never>>;
    /** Delegate `microphone` permission when `true` or `{}`. */
    readonly microphone?: boolean | Readonly<Record<string, never>>;
    /** Delegate `geolocation` permission when `true` or `{}`. */
    readonly geolocation?: boolean | Readonly<Record<string, never>>;
    /** Delegate `clipboard-write` permission when `true` or `{}`. */
    readonly clipboardWrite?: boolean | Readonly<Record<string, never>>;
  };
  /** Optional visual preference requesting a host-drawn container border (`_meta.ui.prefersBorder`). */
  readonly prefersBorder?: boolean;
  /** Optional dedicated sandbox domain hint (`_meta.ui.domain`). */
  readonly domain?: string;
}

/**
 * Validated, immutable `ui://` MCP Apps resource descriptor returned by {@linkcode defineMcpUiResource}.
 *
 * @example
 * ```ts
 * import { defineMcpUiResource, type NetScriptMcpUiResourceDescriptor } from '@netscript/contracts/mcp';
 *
 * const resource: NetScriptMcpUiResourceDescriptor = defineMcpUiResource({
 *   uri: 'ui://acme-whiteboard/editor',
 *   title: 'Interactive Diagram Editor',
 * });
 * ```
 */
export interface NetScriptMcpUiResourceDescriptor {
  /** Resource kind discriminator (`'mcp-ui'`). */
  readonly kind: 'mcp-ui';
  /** Canonical `ui://` resource URI. */
  readonly uri: `ui://${string}`;
  /** Normative MCP Apps media type (`'text/html;profile=mcp-app'`). */
  readonly mimeType: 'text/html;profile=mcp-app';
  /** Optional human-readable resource title. */
  readonly title?: string;
  /** Optional resource description shown to MCP clients. */
  readonly description?: string;
  /** Wire-ready MCP resource `_meta` carrying resource-level `_meta.ui`. */
  readonly _meta?: {
    /** Resource-level MCP Apps UI security and rendering metadata. */
    readonly ui: NetScriptMcpUiResourceMeta;
  };
}

/**
 * Input options accepted by {@linkcode defineA2uiResource}.
 *
 * @example
 * ```ts
 * const input: NetScriptA2uiResourceInput = {
 *   uri: 'a2ui://acme-workflows/draft-preview',
 *   title: 'Pipeline Draft Preview',
 *   catalogIds: ['https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'],
 * };
 * ```
 */
export interface NetScriptA2uiResourceInput {
  /** Canonical `a2ui://` resource URI. */
  readonly uri: string;
  /** Optional human-readable resource title. */
  readonly title?: string;
  /** Optional resource description shown to MCP clients. */
  readonly description?: string;
  /** Optional ordered list of A2UI catalog URIs supported by this resource. */
  readonly catalogIds?: readonly string[];
}

/**
 * Validated, immutable `a2ui://` A2UI-over-MCP resource descriptor returned by {@linkcode defineA2uiResource}.
 *
 * @example
 * ```ts
 * import { defineA2uiResource, type NetScriptA2uiResourceDescriptor } from '@netscript/contracts/mcp';
 *
 * const resource: NetScriptA2uiResourceDescriptor = defineA2uiResource({
 *   uri: 'a2ui://acme-workflows/draft-preview',
 *   title: 'Pipeline Draft Preview',
 * });
 * ```
 */
export interface NetScriptA2uiResourceDescriptor {
  /** Resource kind discriminator (`'a2ui'`). */
  readonly kind: 'a2ui';
  /** Canonical `a2ui://` resource URI. */
  readonly uri: `a2ui://${string}`;
  /** Normative A2UI-over-MCP media type (`'application/a2ui+json'`). */
  readonly mimeType: 'application/a2ui+json';
  /** Optional human-readable resource title. */
  readonly title?: string;
  /** Optional resource description shown to MCP clients. */
  readonly description?: string;
  /** Optional deduplicated list of A2UI catalog URIs supported by this resource. */
  readonly catalogIds?: readonly string[];
  /** Wire-ready MCP resource `_meta` carrying `_meta.a2ui.catalogIds` when declared. */
  readonly _meta?: {
    /** Resource-level A2UI catalog metadata. */
    readonly a2ui: {
      /** Supported A2UI catalog URIs. */
      readonly catalogIds: readonly string[];
    };
  };
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasScheme<TScheme extends string>(
  value: string,
  scheme: TScheme,
): value is `${TScheme}${string}` {
  return value.startsWith(scheme);
}

/** Validates that a URI uses the exact required scheme with a non-empty, whitespace-free body. */
export function assertValidResourceUri<TScheme extends 'ui://' | 'a2ui://'>(
  uri: unknown,
  scheme: TScheme,
  label: string,
): `${TScheme}${string}` {
  if (
    typeof uri !== 'string' || !hasScheme(uri, scheme) || uri.length <= scheme.length ||
    hasDisallowedUriChars(uri)
  ) {
    throw new TypeError(
      `${label} must use the "${scheme}" scheme with a non-empty, whitespace-free path (received ${
        JSON.stringify(uri)
      }).`,
    );
  }
  return uri;
}

function validateOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new TypeError(`${field} must be a string.`);
  }
  return value;
}

function normalizeCsp(raw: unknown): NetScriptMcpUiResourceCsp {
  if (!isPlainObject(raw)) {
    throw new TypeError('MCP UI resource csp must be a plain object.');
  }
  const allowedKeys: ReadonlySet<string> = new Set(CSP_KEYS);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      throw new TypeError(
        `Unknown MCP UI resource csp key "${key}". Expected one of: ${CSP_KEYS.join(', ')}.`,
      );
    }
  }
  const normalized: {
    connectDomains?: readonly string[];
    resourceDomains?: readonly string[];
    frameDomains?: readonly string[];
    baseUriDomains?: readonly string[];
  } = {};

  for (const key of CSP_KEYS) {
    const entries = raw[key];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) {
      throw new TypeError(`MCP UI resource csp.${key} must be an array of origin strings.`);
    }
    const cleaned: string[] = [];
    for (const entry of entries) {
      if (typeof entry !== 'string' || entry.length === 0 || hasDisallowedUriChars(entry)) {
        throw new TypeError(
          `MCP UI resource csp.${key} entries must be non-empty strings without whitespace.`,
        );
      }
      cleaned.push(entry);
    }
    normalized[key] = Object.freeze(cleaned);
  }

  return Object.freeze(normalized);
}

function normalizePermissions(raw: unknown): NetScriptMcpUiResourcePermissions | undefined {
  if (!isPlainObject(raw)) {
    throw new TypeError('MCP UI resource permissions must be a plain object.');
  }
  const allowedKeys: ReadonlySet<string> = new Set(PERMISSION_KEYS);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      throw new TypeError(
        `Unknown MCP UI resource permission "${key}". Expected one of: ${
          PERMISSION_KEYS.join(', ')
        }.`,
      );
    }
  }
  const normalized: {
    camera?: Readonly<Record<string, never>>;
    microphone?: Readonly<Record<string, never>>;
    geolocation?: Readonly<Record<string, never>>;
    clipboardWrite?: Readonly<Record<string, never>>;
  } = {};
  let hasGranted = false;

  for (const key of PERMISSION_KEYS) {
    const val = raw[key];
    if (val === undefined || val === false) continue;
    if (val === true || (isPlainObject(val) && Object.keys(val).length === 0)) {
      normalized[key] = Object.freeze({});
      hasGranted = true;
      continue;
    }
    throw new TypeError(
      `MCP UI resource permissions.${key} must be a boolean or an empty object {}.`,
    );
  }

  return hasGranted ? Object.freeze(normalized) : undefined;
}

function normalizeDomain(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new TypeError('MCP UI resource domain must be a non-empty string.');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || hasDisallowedUriChars(trimmed)) {
    throw new TypeError('MCP UI resource domain must be a non-empty string without whitespace.');
  }
  return trimmed;
}

/**
 * Defines and validates an MCP Apps `ui://` resource descriptor (`text/html;profile=mcp-app`).
 *
 * Security and rendering configuration (`csp`, `permissions`, `prefersBorder`, `domain`) is
 * lowered into resource-level `_meta.ui`, never tool metadata. Ergonomic boolean `true`
 * permissions (such as `{ clipboardWrite: true }`) lower to canonical wire `{}` objects.
 *
 * @param input Resource URI, optional display fields, and optional security/rendering settings.
 * @returns An immutable {@linkcode NetScriptMcpUiResourceDescriptor} with lowered `_meta.ui`.
 * @example
 * ```ts
 * import { defineMcpUiResource } from '@netscript/contracts/mcp';
 *
 * export const editorResource = defineMcpUiResource({
 *   uri: 'ui://acme-whiteboard/editor',
 *   title: 'Interactive Diagram Editor',
 *   csp: { connectDomains: ['https://assets.example.com'] },
 *   permissions: { clipboardWrite: true },
 *   prefersBorder: true,
 * });
 * ```
 */
export function defineMcpUiResource(
  input: NetScriptMcpUiResourceInput,
): NetScriptMcpUiResourceDescriptor {
  if (!isPlainObject(input)) {
    throw new TypeError('defineMcpUiResource expects a configuration object.');
  }
  const uri = assertValidResourceUri(input.uri, 'ui://', 'MCP UI resource URI');
  const title = validateOptionalString(input.title, 'MCP UI resource title');
  const description = validateOptionalString(input.description, 'MCP UI resource description');

  const uiMeta: {
    csp?: NetScriptMcpUiResourceCsp;
    permissions?: NetScriptMcpUiResourcePermissions;
    prefersBorder?: boolean;
    domain?: string;
  } = {};
  let hasUiMeta = false;

  if (input.csp !== undefined) {
    uiMeta.csp = normalizeCsp(input.csp);
    hasUiMeta = true;
  }
  if (input.permissions !== undefined) {
    const normalizedPermissions = normalizePermissions(input.permissions);
    if (normalizedPermissions !== undefined) {
      uiMeta.permissions = normalizedPermissions;
      hasUiMeta = true;
    }
  }
  if (input.prefersBorder !== undefined) {
    if (typeof input.prefersBorder !== 'boolean') {
      throw new TypeError('MCP UI resource prefersBorder must be a boolean.');
    }
    uiMeta.prefersBorder = input.prefersBorder;
    hasUiMeta = true;
  }
  const domain = normalizeDomain(input.domain);
  if (domain !== undefined) {
    uiMeta.domain = domain;
    hasUiMeta = true;
  }

  return Object.freeze({
    kind: 'mcp-ui' as const,
    uri,
    mimeType: MCP_UI_MIME_TYPE,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(hasUiMeta ? { _meta: Object.freeze({ ui: Object.freeze(uiMeta) }) } : {}),
  });
}

/**
 * Defines and validates an A2UI-over-MCP `a2ui://` resource descriptor (`application/a2ui+json`).
 *
 * When `catalogIds` are provided, they are deduplicated and lowered into `_meta.a2ui.catalogIds`.
 *
 * @param input Resource URI, optional display fields, and optional supported A2UI catalog URIs.
 * @returns An immutable {@linkcode NetScriptA2uiResourceDescriptor}.
 * @example
 * ```ts
 * import { defineA2uiResource } from '@netscript/contracts/mcp';
 *
 * export const draftPreviewResource = defineA2uiResource({
 *   uri: 'a2ui://acme-workflows/draft-preview',
 *   title: 'Pipeline Draft Preview',
 *   catalogIds: ['https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'],
 * });
 * ```
 */
export function defineA2uiResource(
  input: NetScriptA2uiResourceInput,
): NetScriptA2uiResourceDescriptor {
  if (!isPlainObject(input)) {
    throw new TypeError('defineA2uiResource expects a configuration object.');
  }
  const uri = assertValidResourceUri(input.uri, 'a2ui://', 'A2UI resource URI');
  const title = validateOptionalString(input.title, 'A2UI resource title');
  const description = validateOptionalString(input.description, 'A2UI resource description');

  let catalogIds: readonly string[] | undefined;
  if (input.catalogIds !== undefined) {
    if (!Array.isArray(input.catalogIds)) {
      throw new TypeError('A2UI resource catalogIds must be an array of URI strings.');
    }
    const seen = new Set<string>();
    for (const entry of input.catalogIds) {
      if (typeof entry !== 'string') {
        throw new TypeError('A2UI resource catalogIds entries must be non-empty strings.');
      }
      const trimmed = entry.trim();
      if (trimmed.length === 0 || hasDisallowedUriChars(trimmed)) {
        throw new TypeError(
          'A2UI resource catalogIds entries must be non-empty strings without whitespace.',
        );
      }
      seen.add(trimmed);
    }
    if (seen.size > 0) {
      catalogIds = Object.freeze([...seen]);
    }
  }

  return Object.freeze({
    kind: 'a2ui' as const,
    uri,
    mimeType: A2UI_MIME_TYPE,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(catalogIds !== undefined
      ? {
        catalogIds,
        _meta: Object.freeze({ a2ui: Object.freeze({ catalogIds }) }),
      }
      : {}),
  });
}
