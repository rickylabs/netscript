/**
 * Server-held and HMAC-SHA256 signed **App Invocation Grants** for `createMcpAppCallHandler`.
 *
 * Binds `{ grantId, principalId, tenantId, sessionId, surfaceId, serverId, resourceUri,
 * allowedTools, allowedResources, expiresAt }` on the server so caller-supplied URL/body
 * `serverId` and `resourceUri` are never trusted as authorization.
 *
 * @module
 */

import { timingSafeEqualString } from './security-guards.ts';

const DEFAULT_GRANT_TTL_MS = 15 * 60_000;

/** Server-minted authorization grant scoping an active MCP App instance. */
export interface McpAppInvocationGrant {
  /** Opaque cryptographic grant identifier. */
  readonly grantId: string;
  /** Owning authenticated principal identifier. */
  readonly principalId: string;
  /** Optional tenant/workspace boundary. */
  readonly tenantId?: string;
  /** Optional chat session/thread boundary. */
  readonly sessionId?: string;
  /** Optional A2UI surface identifier hosting this app. */
  readonly surfaceId?: string;
  /** Authoritative MCP server identifier (never overridden by caller query/body). */
  readonly serverId: string;
  /** Authoritative `ui://` resource URI served to this MCP App. */
  readonly resourceUri: string;
  /** Exact MCP tool names permitted for this app instance. */
  readonly allowedTools: readonly string[];
  /** Optional additional `ui://` resource URIs readable by this app (defaults to `[resourceUri]`). */
  readonly allowedResources?: readonly string[];
  /** Epoch timestamp in milliseconds after which the grant is rejected fail-closed. */
  readonly expiresAt: number;
}

/** Input accepted by {@link mintMcpAppInvocationGrant}. */
export interface MintMcpAppGrantInput {
  /** Optional caller-supplied grant ID (defaults to `crypto.randomUUID()`). */
  readonly grantId?: string;
  /** Owning authenticated principal identifier. */
  readonly principalId: string;
  /** Optional tenant/workspace boundary. */
  readonly tenantId?: string;
  /** Optional chat session/thread boundary. */
  readonly sessionId?: string;
  /** Optional A2UI surface identifier. */
  readonly surfaceId?: string;
  /** Authoritative MCP server identifier. */
  readonly serverId: string;
  /** Authoritative `ui://` resource URI. */
  readonly resourceUri: string;
  /** Explicit allowlist of MCP tool names callable under this grant. */
  readonly allowedTools: readonly string[];
  /** Optional additional `ui://` resource URIs readable under this grant. */
  readonly allowedResources?: readonly string[];
  /** Time-to-live in milliseconds when `expiresAt` is omitted (default `900_000`). */
  readonly ttlMs?: number;
  /** Explicit epoch expiration timestamp in milliseconds. */
  readonly expiresAt?: number;
  /** Clock override for deterministic tests. */
  readonly now?: () => number;
}

/** Storage contract for server-held {@link McpAppInvocationGrant} records. */
export interface McpAppGrantStore {
  /** Persist a newly minted grant. */
  readonly issue: (grant: McpAppInvocationGrant) => void | Promise<void>;
  /** Look up an active unexpired grant by ID, returning `null` when missing or expired. */
  readonly lookup: (
    grantId: string,
  ) => McpAppInvocationGrant | null | undefined | Promise<McpAppInvocationGrant | null | undefined>;
  /** Revoke an active grant immediately. */
  readonly revoke?: (grantId: string) => void | Promise<void>;
}

/** Options configuring {@link createInMemoryMcpAppGrantStore}. */
export interface InMemoryMcpAppGrantStoreOptions {
  /** Clock override for deterministic expiration tests. */
  readonly now?: () => number;
  /** Maximum active grants retained in memory (default `4_096`). */
  readonly maxEntries?: number;
}

/** Mint a validated, frozen {@link McpAppInvocationGrant}. */
export function mintMcpAppInvocationGrant(input: MintMcpAppGrantInput): McpAppInvocationGrant {
  if (!input.principalId || input.principalId.trim().length === 0) {
    throw new Error('mintMcpAppInvocationGrant requires a non-empty principalId.');
  }
  if (!input.serverId || input.serverId.trim().length === 0) {
    throw new Error('mintMcpAppInvocationGrant requires a non-empty serverId.');
  }
  if (!input.resourceUri.startsWith('ui://')) {
    throw new Error('mintMcpAppInvocationGrant requires a ui:// resourceUri.');
  }
  const now = input.now ?? Date.now;
  const ttlMs = input.ttlMs ?? DEFAULT_GRANT_TTL_MS;
  const expiresAt = input.expiresAt ?? (now() + ttlMs);
  if (!Number.isFinite(expiresAt)) {
    throw new Error('mintMcpAppInvocationGrant requires a finite expiresAt.');
  }

  const allowedTools = Object.freeze(
    [...new Set(input.allowedTools.filter((t) => typeof t === 'string' && t.trim().length > 0))],
  );
  const allowedResources = input.allowedResources
    ? Object.freeze(
      [
        ...new Set(
          input.allowedResources.filter((r) => typeof r === 'string' && r.startsWith('ui://')),
        ),
      ],
    )
    : undefined;

  return Object.freeze({
    grantId: input.grantId && input.grantId.trim().length > 0 ? input.grantId : crypto.randomUUID(),
    principalId: input.principalId,
    ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    ...(input.surfaceId !== undefined ? { surfaceId: input.surfaceId } : {}),
    serverId: input.serverId,
    resourceUri: input.resourceUri,
    allowedTools,
    ...(allowedResources ? { allowedResources } : {}),
    expiresAt,
  });
}

/** Create an in-memory server-held {@link McpAppGrantStore} with automatic expiry pruning. */
export function createInMemoryMcpAppGrantStore(
  options: InMemoryMcpAppGrantStoreOptions = {},
): McpAppGrantStore {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? 4_096;
  const grants = new Map<string, McpAppInvocationGrant>();

  const prune = (): void => {
    const current = now();
    for (const [id, grant] of grants.entries()) {
      if (grant.expiresAt <= current) grants.delete(id);
    }
  };

  return {
    issue(grant: McpAppInvocationGrant): void {
      prune();
      if (grants.size >= maxEntries && !grants.has(grant.grantId)) {
        const oldestKey = grants.keys().next().value;
        if (oldestKey !== undefined) grants.delete(oldestKey);
      }
      grants.set(grant.grantId, grant);
    },
    lookup(grantId: string): McpAppInvocationGrant | null {
      const grant = grants.get(grantId);
      if (!grant) return null;
      if (grant.expiresAt <= now()) {
        grants.delete(grantId);
        return null;
      }
      return grant;
    },
    revoke(grantId: string): void {
      grants.delete(grantId);
    },
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replaceAll('-', '+').replaceAll('_', '/') +
    '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string | Uint8Array): Promise<CryptoKey> {
  const keyBytes = typeof secret === 'string' ? new TextEncoder().encode(secret) : secret;
  if (keyBytes.byteLength < 16) {
    throw new Error('HMAC grant signing secret must be at least 16 bytes.');
  }
  return await crypto.subtle.importKey(
    'raw',
    keyBytes.slice(),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/** Sign an {@link McpAppInvocationGrant} into a compact `base64url(payload).base64url(hmac)` token. */
export async function signMcpAppGrantToken(
  grant: McpAppInvocationGrant,
  secret: string | Uint8Array,
): Promise<string> {
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(grant)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64)),
  );
  return `${payloadB64}.${toBase64Url(sig)}`;
}

/** Verify an HMAC-SHA256 signed grant token and return the unexpired {@link McpAppInvocationGrant}, or `null`. */
export async function verifyMcpAppGrantToken(
  token: string,
  secret: string | Uint8Array,
  options: { readonly now?: () => number } = {},
): Promise<McpAppInvocationGrant | null> {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  if (!payloadB64 || !sigB64) return null;

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64)),
  );
  if (!timingSafeEqualString(sigB64, toBase64Url(expectedSig))) return null;

  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes));
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const rec = parsed as Readonly<Record<string, unknown>>;
  if (
    typeof rec.grantId !== 'string' || typeof rec.principalId !== 'string' ||
    typeof rec.serverId !== 'string' || typeof rec.resourceUri !== 'string' ||
    !rec.resourceUri.startsWith('ui://') || !Array.isArray(rec.allowedTools) ||
    typeof rec.expiresAt !== 'number' || !Number.isFinite(rec.expiresAt)
  ) {
    return null;
  }
  const now = options.now ?? Date.now;
  if (rec.expiresAt <= now()) return null;

  return Object.freeze({
    grantId: rec.grantId,
    principalId: rec.principalId,
    ...(typeof rec.tenantId === 'string' ? { tenantId: rec.tenantId } : {}),
    ...(typeof rec.sessionId === 'string' ? { sessionId: rec.sessionId } : {}),
    ...(typeof rec.surfaceId === 'string' ? { surfaceId: rec.surfaceId } : {}),
    serverId: rec.serverId,
    resourceUri: rec.resourceUri,
    allowedTools: Object.freeze(rec.allowedTools.filter((t): t is string => typeof t === 'string')),
    ...(Array.isArray(rec.allowedResources)
      ? {
        allowedResources: Object.freeze(
          rec.allowedResources.filter((r): r is string => typeof r === 'string'),
        ),
      }
      : {}),
    expiresAt: rec.expiresAt,
  });
}
