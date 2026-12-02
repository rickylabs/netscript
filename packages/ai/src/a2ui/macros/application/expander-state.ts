/**
 * Partitioned, bounded, compare-and-swap surface lock/visibility state store for
 * {@link createA2uiMacroExpander}.
 *
 * State is partitioned by `(tenant.id, principal.id, session.id, session.threadId, surfaceId)`
 * so one user/tenant/session NEVER inherits another's `sendDataModel: false` lock or visibility
 * manifest. Each batch snapshots and commits ONLY the surfaces it touches, verifying per-surface
 * version equality synchronously before commit so concurrent batches fail closed instead of
 * overwriting unrelated or updated surfaces.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { SecretGuardOptions } from '../../domain/security.ts';
import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';
import {
  type A2uiDataVisibility,
  type A2uiMacroContext,
  type A2uiMacroPrincipal,
  type A2uiMacroSafeDiagnostic,
  type A2uiMacroSession,
  A2uiMacroStructuralError,
  type A2uiMacroTenant,
  type A2uiVisibilityManifest,
} from '../domain/types.ts';
import { normalizeVisibilityPointer } from '../domain/visibility.ts';
import type { A2uiMacroDefinition } from './define-macro.ts';

/** Error handling policy for recoverable non-structural macro failures. */
export type A2uiMacroErrorPolicy = 'raise' | 'passthrough';

/** Known persisted surface metadata supplied by stateless hosts for cross-turn `updateComponents`. */
export interface A2uiKnownSurfaceMetadata {
  /** Surface's default catalog ID. */
  readonly catalogId?: string;
  /** Verified `sendDataModel` setting from the surface's `createSurface` message (`false` = locked). */
  readonly sendDataModel?: boolean;
  /** Existing visibility map entries previously recorded for this surface. */
  readonly visibilityPaths?: Readonly<Record<string, A2uiDataVisibility>>;
  /** Existing expanded component nodes previously rendered on this surface. */
  readonly components?: readonly A2uiComponentNode[];
}

/** Options for {@link createA2uiMacroExpander}. */
export interface A2uiMacroExpanderOptions {
  /** Registered macro definitions available during inference and expansion. */
  readonly macros: readonly A2uiMacroDefinition<Readonly<Record<string, unknown>>>[];
  /** Base runtime catalogs allowed in expanded output (defaults to `[BASIC_CATALOG_DEFINITION]`). */
  readonly baseCatalogs?: readonly A2uiCatalogDefinition[];
  /** Optional allowlist of base catalog component names visible during inference. */
  readonly passthroughComponents?: readonly string[];
  /** Maximum recursive macro nesting depth (default `8`). */
  readonly maxMacroDepth?: number;
  /**
   * Maximum `(tenant, principal, session, surfaceId)` entries cached in-memory across turns
   * (default `1024`; set `0` for purely stateless operation backed by `ctx.knownSurfaces`).
   * Evicted or untracked entries fail closed for both host-only writes and outbound data-binding
   * reads until the caller supplies `ctx.knownSurfaces` metadata.
   */
  readonly maxTrackedSurfaces?: number;
  /**
   * Error policy for recoverable non-structural failures (`'raise'` default, or `'passthrough'`).
   * Structural/security errors (authz, secrets, truncation, recursion, invalid wire, host-only
   * action leaks, `sendDataModel` lock conflicts, concurrent surface mutations) ALWAYS abort.
   */
  readonly onError?: A2uiMacroErrorPolicy;
  /**
   * Optional expander-level authorization hook executed before each macro.
   * Must explicitly return `true` to authorize (fail-closed).
   */
  readonly authorize?: (
    macroName: string,
    args: Readonly<Record<string, unknown>>,
    ctx: A2uiMacroContext,
  ) => boolean | Promise<boolean>;
  /** Optional secret guard options applied to emitted trees and staged data writes. */
  readonly secretGuard?: SecretGuardOptions;
}

/** Per-request invocation context passed to {@link A2uiMacroExpander.expandMessages}. */
export interface A2uiMacroExpandContext {
  /** Authenticated caller principal. */
  readonly principal: A2uiMacroPrincipal;
  /** Optional tenant boundary. */
  readonly tenant?: A2uiMacroTenant;
  /** Optional session descriptor. */
  readonly session?: A2uiMacroSession;
  /** Optional abort signal. */
  readonly signal?: AbortSignal;
  /** Stream completion flag (`false` indicates truncation and ALWAYS aborts expansion). */
  readonly isFinal?: boolean;
  /** Optional prior surface state supplied by stateless hosts for standalone `updateComponents`. */
  readonly knownSurfaces?: Readonly<Record<string, A2uiKnownSurfaceMetadata>>;
}

/** Result returned by {@link A2uiMacroExpander.expandMessages}. */
export interface A2uiMacroExpansionResult {
  /** Expanded, validated A2UI v1.0 messages with sidecar catalogs stripped. */
  readonly messages: readonly AgentToRendererMessage[];
  /** Per-surface visibility manifests enforcing `sendDataModel: false` and boundary isolation. */
  readonly visibilityManifests: Readonly<Record<string, A2uiVisibilityManifest>>;
  /** Structural-only diagnostics (never carrying raw `dataModel` values). */
  readonly diagnostics: readonly A2uiMacroSafeDiagnostic[];
}

/** Stateful macro catalog transformer and server-side expansion engine. */
export interface A2uiMacroExpander {
  /** Append the inference-only macro sidecar catalog (applying `passthroughComponents` filter). */
  transformCatalogs(
    baseCatalogs?: readonly A2uiCatalogDefinition[],
  ): readonly A2uiCatalogDefinition[];
  /** Expand all macro nodes across a batch of A2UI v1.0 messages transactionally. */
  expandMessages(
    messages: readonly AgentToRendererMessage[],
    ctx: A2uiMacroExpandContext,
  ): Promise<A2uiMacroExpansionResult>;
}

/** Caller identity fields partitioning expander surface state. */
export interface ExpanderScopeIdentity {
  /** Authenticated caller principal. */
  readonly principal: A2uiMacroPrincipal;
  /** Optional tenant boundary. */
  readonly tenant?: A2uiMacroTenant;
  /** Optional session descriptor. */
  readonly session?: A2uiMacroSession;
}

/** Optional stateless-host metadata describing a prior surface for cross-turn updates. */
export interface KnownSurfaceMetadataInput {
  /** Surface's default catalog ID. */
  readonly catalogId?: string;
  /** Verified `sendDataModel` setting from the surface's `createSurface` message. */
  readonly sendDataModel?: boolean;
  /** Previously recorded visibility map entries for this surface. */
  readonly visibilityPaths?: Readonly<Record<string, A2uiDataVisibility>>;
  /** Previously expanded component nodes rendered on this surface. */
  readonly components?: readonly A2uiComponentNode[];
}

/** Immutable snapshot of a single surface persisted in the bounded expander cache. */
export interface PersistedSurfaceRecord {
  /** Surface default catalog ID when known. */
  readonly catalogId?: string;
  /** Verified `sendDataModel` flag when known (`false` = locked). */
  readonly sendDataModel?: boolean;
  /** Whether the full prior visibility map for this surface epoch is verified. */
  readonly visibilityVerified: boolean;
  /** Whether the full prior component graph for this surface epoch is verified. */
  readonly componentsVerified: boolean;
  /** Persisted visibility map entries. */
  readonly visibility: ReadonlyMap<string, A2uiDataVisibility>;
  /** Persisted expanded component nodes by ID. */
  readonly components: ReadonlyMap<string, A2uiComponentNode>;
}

interface VersionedSurfaceEntry {
  readonly version: number;
  /** `null` represents a deleted-surface tombstone for concurrent CAS detection. */
  readonly record: PersistedSurfaceRecord | null;
}

/** Per-batch isolated draft covering ONLY surfaces touched by the incoming message batch. */
export interface BatchSurfaceDraft {
  readonly touchedSurfaceIds: ReadonlySet<string>;
  readonly readVersions: ReadonlyMap<string, number>;
  readonly catalogs: Map<string, string>;
  readonly visibility: Map<string, Map<string, A2uiDataVisibility>>;
  readonly sendDataModel: Map<string, boolean>;
  readonly components: Map<string, Map<string, A2uiComponentNode>>;
  readonly visibilityVerified: Set<string>;
  readonly componentsVerified: Set<string>;
  readonly deletedSurfaces: Set<string>;
}

/** Bounded, principal/tenant/session-partitioned CAS store for macro expander state. */
export interface ScopedSurfaceStore {
  /** Maximum tracked `(scope, surfaceId)` entries (`0` = purely stateless). */
  readonly maxTrackedSurfaces: number;
  /** Snapshot ONLY `touchedSurfaceIds` for this caller identity, seeding `knownSurfaces`. */
  snapshotForBatch(
    ctx: ExpanderScopeIdentity,
    touchedSurfaceIds: ReadonlySet<string>,
    knownSurfaces?: Readonly<Record<string, KnownSurfaceMetadataInput>>,
  ): BatchSurfaceDraft;
  /** Verify CAS versions and commit ONLY `draft.touchedSurfaceIds` synchronously. */
  commitBatch(ctx: ExpanderScopeIdentity, draft: BatchSurfaceDraft): void;
}

/** Build the composite partition key isolating surface state across tenants, principals, and sessions. */
export function buildExpanderSurfaceKey(ctx: ExpanderScopeIdentity, surfaceId: string): string {
  return JSON.stringify([
    ctx.tenant !== undefined ? ctx.tenant.id : null,
    ctx.principal.id,
    ctx.session !== undefined ? ctx.session.id : null,
    ctx.session !== undefined && ctx.session.threadId !== undefined ? ctx.session.threadId : null,
    surfaceId,
  ]);
}

/** Extract the set of all surface IDs referenced by a batch of agent-to-renderer messages. */
export function collectTouchedSurfaceIds(
  messages: readonly AgentToRendererMessage[],
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const msg of messages) {
    if ('createSurface' in msg) ids.add(msg.createSurface.surfaceId);
    else if ('updateComponents' in msg) ids.add(msg.updateComponents.surfaceId);
    else if ('updateDataModel' in msg) ids.add(msg.updateDataModel.surfaceId);
    else if ('deleteSurface' in msg) ids.add(msg.deleteSurface.surfaceId);
    else if ('callRendererFunction' in msg && msg.callRendererFunction.surfaceId) {
      ids.add(msg.callRendererFunction.surfaceId);
    }
  }
  return ids;
}

/** Create a bounded, partitioned compare-and-swap surface store (`maxTrackedSurfaces` default 1024). */
export function createScopedSurfaceStore(maxTrackedSurfaces = 1024): ScopedSurfaceStore {
  const limit = Number.isFinite(maxTrackedSurfaces) && maxTrackedSurfaces >= 0
    ? Math.floor(maxTrackedSurfaces)
    : 1024;
  const entries = new Map<string, VersionedSurfaceEntry>();
  let nextVersion = 1;

  return {
    maxTrackedSurfaces: limit,

    snapshotForBatch(
      ctx: ExpanderScopeIdentity,
      touchedSurfaceIds: ReadonlySet<string>,
      knownSurfaces?: Readonly<Record<string, KnownSurfaceMetadataInput>>,
    ): BatchSurfaceDraft {
      const readVersions = new Map<string, number>();
      const catalogs = new Map<string, string>();
      const visibility = new Map<string, Map<string, A2uiDataVisibility>>();
      const sendDataModel = new Map<string, boolean>();
      const components = new Map<string, Map<string, A2uiComponentNode>>();
      const visibilityVerified = new Set<string>();
      const componentsVerified = new Set<string>();

      for (const sid of touchedSurfaceIds) {
        const key = buildExpanderSurfaceKey(ctx, sid);
        const existing = entries.get(key);
        readVersions.set(sid, existing?.version ?? 0);
        const rec = existing?.record ?? null;
        if (rec) {
          if (rec.catalogId !== undefined) catalogs.set(sid, rec.catalogId);
          if (rec.sendDataModel !== undefined) sendDataModel.set(sid, rec.sendDataModel);
          if (rec.visibility.size > 0) visibility.set(sid, new Map(rec.visibility));
          if (rec.components.size > 0) components.set(sid, new Map(rec.components));
          if (rec.visibilityVerified) visibilityVerified.add(sid);
          if (rec.componentsVerified) componentsVerified.add(sid);
        }

        const known = knownSurfaces && Object.hasOwn(knownSurfaces, sid)
          ? knownSurfaces[sid]
          : undefined;
        if (known) {
          if (known.catalogId !== undefined && !catalogs.has(sid)) {
            catalogs.set(sid, known.catalogId);
          }
          if (known.sendDataModel !== undefined && !sendDataModel.has(sid)) {
            sendDataModel.set(sid, known.sendDataModel);
          }
          if (known.visibilityPaths !== undefined) {
            visibilityVerified.add(sid);
            let vis = visibility.get(sid);
            if (!vis) {
              vis = new Map();
              visibility.set(sid, vis);
            }
            for (const [p, tier] of Object.entries(known.visibilityPaths)) {
              const norm = normalizeVisibilityPointer(p);
              if (!vis.has(norm)) vis.set(norm, tier);
            }
          }
          if (known.components !== undefined) {
            componentsVerified.add(sid);
            let compMap = components.get(sid);
            if (!compMap) {
              compMap = new Map();
              components.set(sid, compMap);
            }
            for (const c of known.components) {
              if (!compMap.has(c.id)) compMap.set(c.id, c);
            }
          }
        }
      }

      return {
        touchedSurfaceIds,
        readVersions,
        catalogs,
        visibility,
        sendDataModel,
        components,
        visibilityVerified,
        componentsVerified,
        deletedSurfaces: new Set(),
      };
    },

    commitBatch(ctx: ExpanderScopeIdentity, draft: BatchSurfaceDraft): void {
      if (limit === 0 || draft.touchedSurfaceIds.size === 0) return;

      // Phase 1: verify EVERY touched surface version before mutating anything (atomic CAS).
      for (const sid of draft.touchedSurfaceIds) {
        const key = buildExpanderSurfaceKey(ctx, sid);
        const currentVersion = entries.get(key)?.version ?? 0;
        const expectedVersion = draft.readVersions.get(sid) ?? 0;
        if (currentVersion !== expectedVersion) {
          throw new A2uiMacroStructuralError(
            `Concurrent modification detected on surface "${sid}" during macro expansion.`,
            'A2UI_MACRO_CONCURRENT_SURFACE_MUTATION',
          );
        }
      }

      // Phase 2: commit ONLY surfaces touched by this batch and enforce LRU bound.
      for (const sid of draft.touchedSurfaceIds) {
        const key = buildExpanderSurfaceKey(ctx, sid);
        const version = ++nextVersion;
        entries.delete(key);
        if (draft.deletedSurfaces.has(sid)) {
          entries.set(key, { version, record: null });
        } else {
          entries.set(key, {
            version,
            record: {
              ...(draft.catalogs.has(sid) ? { catalogId: draft.catalogs.get(sid) } : {}),
              ...(draft.sendDataModel.has(sid)
                ? { sendDataModel: draft.sendDataModel.get(sid) }
                : {}),
              visibilityVerified: draft.visibilityVerified.has(sid),
              componentsVerified: draft.componentsVerified.has(sid),
              visibility: new Map(draft.visibility.get(sid) ?? []),
              components: new Map(draft.components.get(sid) ?? []),
            },
          });
        }
        while (entries.size > limit) {
          const oldestKey = entries.keys().next().value;
          if (oldestKey === undefined) break;
          entries.delete(oldestKey);
        }
      }
    },
  };
}
