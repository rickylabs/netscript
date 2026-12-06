/**
 * Provenance header formatting, parsing, drift inspection, and AppTarget path resolution for
 * app-owned starter files.
 *
 * @module
 */

import type { AppTarget } from '../../protocol/mod.ts';

/** Marker tag written on the first body line of every starter provenance header. */
export const STARTER_PROVENANCE_TAG = '@netscript-starter' as const;

/** Plugin identity metadata stamped into an app-owned starter header. */
export interface StarterProvenanceInput {
  /** Published plugin package name that emitted the starter (for example `'@netscript/plugin-ai'`). */
  readonly plugin: string;
  /** Resource name declared on the plugin (for example `'chat-route'`). */
  readonly resource: string;
  /** Exact plugin version when the starter was landed. */
  readonly version: string;
}

/** Parsed provenance metadata carried by a landed app-owned starter file. */
export interface StarterProvenance extends StarterProvenanceInput {
  /** Lowercase hex SHA-256 digest of the UTF-8 body following the provenance header. */
  readonly sha256: string;
}

/** Result of parsing a landed starter file into its provenance header and source body. */
export interface ParsedStarterFile {
  /** Parsed provenance metadata from the leading starter header. */
  readonly provenance: StarterProvenance;
  /** Source text following the provenance header and its blank separator line. */
  readonly body: string;
}

/** Why an existing app-owned starter file is classified as drifted. */
export type StarterDriftReason = 'local-edit' | 'missing-provenance' | 'upstream-changed';

/** Outcome of checking an existing app-owned starter file for local or upstream drift. */
export type StarterDriftInspection =
  | {
    /** The file has a valid provenance header and its body matches the recorded digest. */
    readonly status: 'clean';
    /** Provenance parsed from the file header. */
    readonly provenance: StarterProvenance;
  }
  | {
    /** The file differs from a clean starter and must be reported rather than overwritten. */
    readonly status: 'drifted';
    /** Classification of the detected drift. */
    readonly reason: StarterDriftReason;
    /** Parsed provenance when a valid header was present. */
    readonly provenance?: StarterProvenance;
    /** Actual SHA-256 digest of the file body when a valid header was present. */
    readonly actualBodySha256?: string;
  };

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const CONTROL_CHAR_PATTERN = /[\r\n\0]/;
const PROVENANCE_HEADER_PATTERN =
  /^\/\*\n \* @netscript-starter\n((?: \* [a-z0-9]+: [^\n]+\n)+) \*\/\n\n/;
const REQUIRED_HEADER_KEYS = ['plugin', 'resource', 'version', 'sha256'] as const;

function normalizeStarterText(text: string): string {
  const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
  return withoutBom.replace(/\r\n/g, '\n');
}

/**
 * Compute the lowercase hex SHA-256 digest of a starter body's UTF-8 bytes after stripping any
 * leading UTF-8 BOM and normalizing CRLF line endings to LF.
 *
 * @param body Source text below the provenance header.
 * @returns 64-character lowercase hex SHA-256 digest.
 */
export async function computeStarterBodySha256(body: string): Promise<string> {
  const bytes = new TextEncoder().encode(normalizeStarterText(body));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Prepend the canonical `@netscript-starter` provenance header to an app-owned starter body.
 *
 * Uses a standard non-JSDoc block comment so TypeScript, TSX, JavaScript, and CSS files
 * accept it cleanly without colliding with file-level JSDoc comments. Any leading BOM is stripped
 * and CRLF line endings are normalized to LF before hashing and emitting so Windows checkouts
 * remain drift-free. Reformatting a landed starter under a custom formatter config that differs
 * from the scaffold default changes the body digest and reports as `local-edit` drift (false
 * positive; the file is never overwritten).
 *
 * @param body Generated starter source body.
 * @param metadata Plugin, resource, and version provenance.
 * @returns Starter source text carrying its parseable provenance header.
 */
export async function formatStarterWithProvenance(
  body: string,
  metadata: StarterProvenanceInput,
): Promise<string> {
  assertHeaderValue('plugin', metadata.plugin);
  assertHeaderValue('resource', metadata.resource);
  assertHeaderValue('version', metadata.version);
  const normalizedBody = normalizeStarterText(body);
  const sha256 = await computeStarterBodySha256(normalizedBody);
  return [
    '/*',
    ` * ${STARTER_PROVENANCE_TAG}`,
    ` * plugin: ${metadata.plugin}`,
    ` * resource: ${metadata.resource}`,
    ` * version: ${metadata.version}`,
    ` * sha256: ${sha256}`,
    ' */',
    '',
    normalizedBody,
  ].join('\n');
}

/**
 * Parse a leading `@netscript-starter` provenance header from a starter file.
 *
 * Strips any leading UTF-8 BOM and normalizes CRLF line endings to LF before matching so
 * cross-platform checkouts parse identically. Returns `null` when the file does not start with a
 * well-formed provenance header carrying exactly `plugin`, `resource`, `version`, and a
 * 64-hex-character `sha256`, or when any value contains comment-closing tokens (`*\/`).
 *
 * @param content Full text of a candidate starter file.
 * @returns Parsed provenance and LF-normalized trailing body, or `null` if absent or malformed.
 */
export function parseStarterProvenance(content: string): ParsedStarterFile | null {
  const normalized = normalizeStarterText(content);
  const match = PROVENANCE_HEADER_PATTERN.exec(normalized);
  if (!match) return null;

  const fields = new Map<string, string>();
  const lines = match[1].split('\n').filter((line) => line.length > 0);
  for (const line of lines) {
    const fieldMatch = /^ \* ([a-z0-9]+): ([^\n]+)$/.exec(line);
    if (!fieldMatch) return null;
    const key = fieldMatch[1];
    const value = fieldMatch[2].trim();
    if (value.length === 0 || value.includes('*/') || fields.has(key)) return null;
    fields.set(key, value);
  }

  if (fields.size !== REQUIRED_HEADER_KEYS.length) return null;
  for (const key of REQUIRED_HEADER_KEYS) {
    if (!fields.has(key)) return null;
  }

  const plugin = fields.get('plugin') ?? '';
  const resource = fields.get('resource') ?? '';
  const version = fields.get('version') ?? '';
  const sha256 = fields.get('sha256') ?? '';
  if (!SHA256_HEX_PATTERN.test(sha256)) return null;

  return {
    provenance: { plugin, resource, version, sha256 },
    body: normalized.slice(match[0].length),
  };
}

/**
 * Classify an existing app-owned starter file as `clean` or `drifted`.
 *
 * A file is recognized as clean through its provenance header when the header parses cleanly and
 * the SHA-256 digest of its body matches `provenance.sha256`. When `expectedContent` is supplied,
 * differences between the landed body (or plugin/resource identity) and the current generator
 * output are reported as `upstream-changed` drift so callers preserve the existing app-owned file.
 *
 * @param existingContent Current file content on disk.
 * @param expectedContent Optional stamped content produced by the current generator.
 * @returns Drift inspection result.
 */
export async function inspectStarterDrift(
  existingContent: string,
  expectedContent?: string,
): Promise<StarterDriftInspection> {
  const parsed = parseStarterProvenance(existingContent);
  if (!parsed) {
    return { status: 'drifted', reason: 'missing-provenance' };
  }

  const actualBodySha256 = await computeStarterBodySha256(parsed.body);
  if (actualBodySha256 !== parsed.provenance.sha256) {
    return {
      status: 'drifted',
      reason: 'local-edit',
      provenance: parsed.provenance,
      actualBodySha256,
    };
  }

  if (expectedContent !== undefined) {
    const expected = parseStarterProvenance(expectedContent);
    if (expected) {
      if (
        parsed.provenance.plugin !== expected.provenance.plugin ||
        parsed.provenance.resource !== expected.provenance.resource ||
        parsed.body !== expected.body
      ) {
        return {
          status: 'drifted',
          reason: 'upstream-changed',
          provenance: parsed.provenance,
          actualBodySha256,
        };
      }
    } else if (normalizeStarterText(existingContent) !== normalizeStarterText(expectedContent)) {
      return {
        status: 'drifted',
        reason: 'upstream-changed',
        provenance: parsed.provenance,
        actualBodySha256,
      };
    }
  }

  return { status: 'clean', provenance: parsed.provenance };
}

/**
 * Resolve an app-relative starter path against an {@link AppTarget}.
 *
 * Produces a normalized POSIX workspace-relative path (for example `'apps/web/routes/chat.tsx'`,
 * or `'routes/chat.tsx'` when `target.app === '.'`). Rejects empty paths, NUL bytes, absolute
 * paths, and parent-directory (`..`) traversal segments.
 *
 * @param target Target frontend application.
 * @param appRelativePath App-relative path such as `'routes/chat.tsx'`.
 * @returns Workspace-relative POSIX artifact path.
 */
export function resolveAppTargetPath(target: AppTarget, appRelativePath: string): string {
  const normalizedApp = normalizeRelativeSegmentPath(target.app, 'target.app', true);
  const normalizedFile = normalizeRelativeSegmentPath(appRelativePath, 'appRelativePath', false);
  return normalizedApp === '.' ? normalizedFile : `${normalizedApp}/${normalizedFile}`;
}

function assertHeaderValue(field: string, value: string): void {
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== value ||
    CONTROL_CHAR_PATTERN.test(value) ||
    value.includes('*/')
  ) {
    throw new TypeError(
      `Invalid starter provenance ${field}: expected a single-line non-empty string without comment-close markers.`,
    );
  }
}

function normalizeRelativeSegmentPath(
  rawPath: string,
  label: string,
  allowCurrentDir: boolean,
): string {
  if (rawPath.length === 0 || rawPath.includes('\0')) {
    throw new TypeError(`Invalid ${label}: path must be non-empty and contain no NUL bytes.`);
  }
  const slashNormalized = rawPath.replaceAll('\\', '/');
  if (
    slashNormalized.startsWith('/') ||
    /^[A-Za-z]:\//.test(slashNormalized)
  ) {
    throw new TypeError(`Invalid ${label} "${rawPath}": absolute paths are not allowed.`);
  }
  const trimmed = slashNormalized.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (trimmed === '' || trimmed === '.') {
    if (allowCurrentDir) return '.';
    throw new TypeError(`Invalid ${label} "${rawPath}": expected a relative file path.`);
  }
  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new TypeError(
        `Invalid ${label} "${rawPath}": path traversal or empty segments are not allowed.`,
      );
    }
  }
  return segments.join('/');
}
