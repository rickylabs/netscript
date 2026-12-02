/**
 * Shared fail-closed security controls for A2UI v1.0 and MCP Apps:
 * - {@link OriginCheckedLinkPolicy} (`openUrl`, `ui/open-link`, host links)
 * - {@link assertNoUnredactedSecrets} (zero-dependency structural secret guard)
 *
 * @module
 */

/** Trusted provenance source of a URL evaluated by {@link OriginCheckedLinkPolicy}. */
export type LinkProvenanceSource = 'model' | 'host-verified';

/** Machine-readable rejection reason returned by {@link OriginCheckedLinkPolicy.evaluate}. */
export type LinkRejectionReason =
  | 'invalid-url'
  | 'disallowed-scheme'
  | 'credentials-in-url'
  | 'origin-not-allowlisted'
  | 'privileged-origin-from-untrusted-source'
  | 'missing-user-activation';

/** Input passed to {@link OriginCheckedLinkPolicy.evaluate}. */
export interface LinkPolicyEvaluationInput {
  /** Candidate URL string. */
  readonly url: string;
  /** Provenance: `'host-verified'` must ONLY come from trusted server/host code. */
  readonly source: LinkProvenanceSource;
  /** Whether a transient user gesture initiated the navigation. */
  readonly userActivated?: boolean;
  /** Whether this evaluation requires transient user activation (e.g. `openUrl` / `ui/open-link`). */
  readonly requireUserActivation?: boolean;
}

/** Decision returned by {@link OriginCheckedLinkPolicy.evaluate}. */
export type LinkPolicyDecision =
  | { readonly allowed: true; readonly url: string; readonly origin: string }
  | { readonly allowed: false; readonly reason: LinkRejectionReason };

/** Configuration for {@link createOriginCheckedLinkPolicy}. */
export interface OriginCheckedLinkPolicyOptions {
  /** Origins whose hosts are blocked when `source !== 'host-verified'` (protects against `http://` downgrade too). */
  readonly privilegedOrigins?: readonly string[];
  /** Optional explicit origin allowlist; when non-empty, all other origins are rejected. */
  readonly allowedOrigins?: readonly string[];
  /** Permitted URL protocols (defaults strictly to `['https:', 'http:']`). */
  readonly allowedProtocols?: readonly ('https:' | 'http:')[];
}

/** Fail-closed URL policy governing A2UI `openUrl`, MCP Apps `ui/open-link`, and host links. */
export interface OriginCheckedLinkPolicy {
  /** Evaluate whether a URL may be opened under the configured security policy. */
  readonly evaluate: (input: LinkPolicyEvaluationInput) => LinkPolicyDecision;
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '');
}

function normalizeOriginAndHostSets(
  origins: readonly string[] | undefined,
): { readonly origins: Set<string>; readonly hostnames: Set<string> } {
  const originSet = new Set<string>();
  const hostSet = new Set<string>();
  if (!origins) return { origins: originSet, hostnames: hostSet };
  for (const raw of origins) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        originSet.add(parsed.origin);
        hostSet.add(normalizeHostname(parsed.hostname));
      }
    } catch {
      // Ignore malformed config entries rather than weakening enforcement.
    }
  }
  return { origins: originSet, hostnames: hostSet };
}

/**
 * Create a fail-closed {@link OriginCheckedLinkPolicy}.
 *
 * Rejects non-`http(s):` schemes (`javascript:`, `data:`, `blob:`, `file:`), credentials embedded
 * in URLs (`user:pass@`), unallowlisted origins, model-authored URLs targeting `privilegedOrigins`
 * (matching both origin and hostname to prevent `http://` scheme downgrades), and unactivated
 * navigations when `requireUserActivation` is `true`.
 *
 * @param options Optional policy configuration (`privilegedOrigins`, `allowedOrigins`, `allowedProtocols`).
 * @returns Reusable fail-closed link policy.
 * @example
 * ```ts
 * import { createOriginCheckedLinkPolicy } from '@netscript/ai/a2ui';
 *
 * const policy = createOriginCheckedLinkPolicy({
 *   privilegedOrigins: ['https://workflows.acme.example'],
 * });
 * policy.evaluate({ url: 'https://workflows.acme.example/runs/1', source: 'model' }).allowed; // false
 * policy.evaluate({ url: 'https://workflows.acme.example/runs/1', source: 'host-verified' }).allowed; // true
 * ```
 */
export function createOriginCheckedLinkPolicy(
  options: OriginCheckedLinkPolicyOptions = {},
): OriginCheckedLinkPolicy {
  const privileged = normalizeOriginAndHostSets(options.privilegedOrigins);
  const allowlist = options.allowedOrigins && options.allowedOrigins.length > 0
    ? normalizeOriginAndHostSets(options.allowedOrigins).origins
    : undefined;
  const protocols = new Set<string>(options.allowedProtocols ?? ['https:', 'http:']);

  return {
    evaluate(input: LinkPolicyEvaluationInput): LinkPolicyDecision {
      if (input.requireUserActivation && input.userActivated !== true) {
        return { allowed: false, reason: 'missing-user-activation' };
      }
      let parsed: URL;
      try {
        parsed = new URL(input.url);
      } catch {
        return { allowed: false, reason: 'invalid-url' };
      }
      if (!protocols.has(parsed.protocol)) {
        return { allowed: false, reason: 'disallowed-scheme' };
      }
      if (parsed.username !== '' || parsed.password !== '') {
        return { allowed: false, reason: 'credentials-in-url' };
      }
      if (allowlist !== undefined && !allowlist.has(parsed.origin)) {
        return { allowed: false, reason: 'origin-not-allowlisted' };
      }
      const isPrivilegedTarget = privileged.origins.has(parsed.origin) ||
        privileged.hostnames.has(normalizeHostname(parsed.hostname));
      if (input.source !== 'host-verified' && isPrivilegedTarget) {
        return { allowed: false, reason: 'privileged-origin-from-untrusted-source' };
      }
      return { allowed: true, url: parsed.toString(), origin: parsed.origin };
    },
  };
}

/**
 * Presence-only redacted secret handle structurally aligned with RFC 0010 `RedactedSecretHandle`.
 */
export interface StructuralRedactedSecretHandle {
  /** Discriminant marking this object as a presence-only redacted secret handle. */
  readonly kind: 'redacted-secret';
  /** Whether the underlying secret is configured (never carries the secret value). */
  readonly present: boolean;
}

/**
 * Check whether a value is strictly a presence-only {@link StructuralRedactedSecretHandle}
 * carrying ONLY own properties `{ kind: 'redacted-secret', present: boolean }` (no extra fields).
 *
 * @param value Candidate value to inspect.
 * @returns `true` ONLY when `value` has exact own keys `kind` and `present` with valid types.
 * @example
 * ```ts
 * import { isRedactedSecretHandle } from '@netscript/ai/a2ui';
 *
 * isRedactedSecretHandle({ kind: 'redacted-secret', present: true }); // true
 * isRedactedSecretHandle({ kind: 'redacted-secret', present: true, apiKey: 'x' }); // false
 * ```
 */
export function isRedactedSecretHandle(value: unknown): value is StructuralRedactedSecretHandle {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.getOwnPropertySymbols(value).length !== 0) return false;
  const keys = Object.getOwnPropertyNames(value);
  if (keys.length !== 2) return false;
  if (!Object.hasOwn(value, 'kind') || !Object.hasOwn(value, 'present')) return false;
  const record = value as Record<string, unknown>;
  return record.kind === 'redacted-secret' && typeof record.present === 'boolean';
}

/** Options configuring {@link assertNoUnredactedSecrets}. */
export interface SecretGuardOptions {
  /** Additional case-insensitive property names whose non-redacted string values must be rejected. */
  readonly sensitiveKeyNames?: readonly string[];
  /** Optional custom secret-string predicate (e.g. token prefix detector). */
  readonly isSecretString?: (value: string) => boolean;
}

const DEFAULT_SECRET_KEY_PATTERN =
  /(?:(?:^|[_-])?(?:password|passwd|secret|api[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|bearer[_-]?token|auth[_-]?token|session[_-]?token|id[_-]?token)$|^authorization$|^token$)/i;

const DEFAULT_SECRET_VALUE_PATTERN =
  /(?:^|[\s=:,"'({\[])(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

/**
 * Fail-closed structural guard rejecting unredacted secret wrappers, sensitive key values, or
 * raw secret-shaped credentials before serializing A2UI `dataModel`, component props, or payloads.
 *
 * Strict presence-only {@link StructuralRedactedSecretHandle} objects (`{ kind, present }` only)
 * pass cleanly; any object carrying additional properties is walked completely.
 *
 * @param value Candidate payload to inspect recursively (cycle-safe).
 * @param options Optional custom key names or secret-string predicate.
 * @throws {Error} When an unredacted secret is detected (error message never echoes the secret value).
 * @example
 * ```ts
 * import { assertNoUnredactedSecrets } from '@netscript/ai/a2ui';
 *
 * assertNoUnredactedSecrets({ apiKey: { kind: 'redacted-secret', present: true } }); // OK
 * ```
 */
export function assertNoUnredactedSecrets(value: unknown, options: SecretGuardOptions = {}): void {
  const customKeys = new Set(
    (options.sensitiveKeyNames ?? []).map((key) => key.toLowerCase()),
  );
  const seen = new WeakSet<object>();

  const walk = (node: unknown, path: string): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (DEFAULT_SECRET_VALUE_PATTERN.test(node) || options.isSecretString?.(node) === true) {
        throw new Error(`Unredacted secret-shaped value blocked at "${path}".`);
      }
      return;
    }
    if (typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (isRedactedSecretHandle(node)) return;

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], `${path}/${i}`);
      }
      return;
    }

    const record = node as Record<string, unknown>;
    if (record.kind === 'redacted-secret') {
      throw new Error(`Malformed redacted-secret handle blocked at "${path}".`);
    }
    if (record.__secret === true || record.redacted === false) {
      throw new Error(`Unredacted secret wrapper blocked at "${path}".`);
    }

    for (const key of Object.getOwnPropertyNames(record)) {
      const child = record[key];
      const childPath = `${path}/${key}`;
      const isSensitiveKey = DEFAULT_SECRET_KEY_PATTERN.test(key) ||
        customKeys.has(key.toLowerCase());
      if (isSensitiveKey) {
        const isSafeEmpty = child === null || child === undefined || child === '';
        if (!isSafeEmpty && !isRedactedSecretHandle(child)) {
          throw new Error(`Unredacted secret field "${key}" blocked at "${childPath}".`);
        }
      }
      walk(child, childPath);
    }
  };

  walk(value, '');
}
