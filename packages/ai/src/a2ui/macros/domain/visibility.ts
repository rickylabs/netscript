/**
 * Data-isolation visibility manifest, outbound boundary filtering, `action.context` guard,
 * and canary-safe diagnostic formatting for A2UI macros.
 *
 * Enforces NetScript A2UI macro data-isolation invariants:
 * - Any surface containing `'host-only'` (or non-`'model-visible'`) paths locks `sendDataModel: false`.
 * - Action bindings referencing `'host-only'` paths are rejected across all outgoing components.
 * - Outbound model/guest boundaries serialize ONLY paths explicitly allowed for that tier.
 * - Model-facing diagnostics emit structural code/path ONLY — never raw `dataModel` values.
 *
 * @module
 */

import { applyDataModelUpdate, resolveJsonPointer } from '../../domain/json-pointer.ts';
import type { A2uiComponentNode } from '../../domain/types.ts';
import {
  type A2uiDataVisibility,
  A2uiMacroError,
  type A2uiMacroSafeDiagnostic,
  A2uiMacroStructuralError,
  type A2uiVisibilityManifest,
} from './types.ts';

/** Normalize an RFC 6901 pointer string to a canonical leading-slash form. */
export function normalizeVisibilityPointer(pointer: string): string {
  if (pointer === '' || pointer === '/') return '/';
  return pointer.startsWith('/') ? pointer : `/${pointer}`;
}

/** Check whether two normalized JSON Pointers overlap (same path, ancestor, or descendant). */
export function pointersOverlap(a: string, b: string): boolean {
  const na = normalizeVisibilityPointer(a);
  const nb = normalizeVisibilityPointer(b);
  if (na === '/' || nb === '/') return true;
  if (na === nb) return true;
  return na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
}

/** Build an immutable {@link A2uiVisibilityManifest} from normalized pointer-to-visibility entries. */
export function computeVisibilityManifest(
  surfaceId: string,
  entries: ReadonlyMap<string, A2uiDataVisibility>,
): A2uiVisibilityManifest {
  const paths: Record<string, A2uiDataVisibility> = {};
  let locked = false;
  for (const [rawPointer, visibility] of entries.entries()) {
    const pointer = normalizeVisibilityPointer(rawPointer);
    paths[pointer] = visibility;
    if (visibility !== 'model-visible') locked = true;
  }
  return Object.freeze({
    surfaceId,
    sendDataModelLocked: locked,
    paths: Object.freeze(paths),
  });
}

/**
 * Filter a surface `dataModel` for an outbound serialization boundary (`'model'` or `'guest'`).
 *
 * - `'model'` retains ONLY paths explicitly declared `'model-visible'`.
 * - `'guest'` retains ONLY paths explicitly declared `'guest-readable'`.
 * `'host-only'` paths are NEVER serialized across either boundary.
 */
export function filterDataModelForBoundary(
  dataModel: unknown,
  manifest: A2uiVisibilityManifest,
  boundary: 'model' | 'guest',
): Readonly<Record<string, unknown>> {
  const requiredTier: A2uiDataVisibility = boundary === 'model'
    ? 'model-visible'
    : 'guest-readable';
  const hostOnlyPaths = Object.entries(manifest.paths)
    .filter(([, tier]) => tier === 'host-only')
    .map(([p]) => p);

  if (typeof dataModel !== 'object' || dataModel === null || Array.isArray(dataModel)) {
    return {};
  }
  const sourceModel = dataModel as Readonly<Record<string, unknown>>;
  let projected: Readonly<Record<string, unknown>> = {};
  for (const [pointer, tier] of Object.entries(manifest.paths)) {
    if (tier !== requiredTier) continue;
    // Never include a path overlapping an explicitly host-only subtree.
    if (hostOnlyPaths.some((hp) => hp !== pointer && pointersOverlap(pointer, hp))) continue;
    const resolved = resolveJsonPointer(sourceModel, pointer);
    if (resolved !== undefined) {
      projected = applyDataModelUpdate(projected, pointer, structuredClone(resolved));
    }
  }
  return projected;
}

function joinPointer(basePath: string, relativePath: string): string {
  const normBase = normalizeVisibilityPointer(basePath);
  if (relativePath === '') return normBase;
  const trimmedRel = relativePath.replace(/^\/+/, '');
  return normBase === '/' ? `/${trimmedRel}` : `${normBase}/${trimmedRel}`;
}

function collectRawPathReferences(value: unknown, out: string[]): void {
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) collectRawPathReferences(item, out);
    return;
  }
  const rec = value as Record<string, unknown>;
  if (Object.hasOwn(rec, '@path') && typeof rec['@path'] === 'string') {
    out.push(rec['@path']);
  }
  for (const v of Object.values(rec)) {
    collectRawPathReferences(v, out);
  }
}

function collectActionPayloadTargets(value: unknown, targets: unknown[]): void {
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) collectActionPayloadTargets(item, targets);
    return;
  }
  const rec = value as Record<string, unknown>;
  if (
    Object.hasOwn(rec, 'event') && typeof rec.event === 'object' && rec.event !== null &&
    !Array.isArray(rec.event)
  ) {
    const ev = rec.event as Record<string, unknown>;
    if (ev.context !== undefined) targets.push(ev.context);
  }
  if (
    Object.hasOwn(rec, 'functionCall') && typeof rec.functionCall === 'object' &&
    rec.functionCall !== null && !Array.isArray(rec.functionCall)
  ) {
    const fc = rec.functionCall as Record<string, unknown>;
    if (fc.args !== undefined) targets.push(fc.args);
  }
  for (const [k, v] of Object.entries(rec)) {
    if (k === 'id' || k === 'component' || k === '@catalogId') continue;
    collectActionPayloadTargets(v, targets);
  }
}

function extractDirectChildIds(comp: A2uiComponentNode): string[] {
  const ids: string[] = [];
  if (typeof comp.child === 'string') ids.push(comp.child);
  if (typeof comp.trigger === 'string') ids.push(comp.trigger);
  if (typeof comp.content === 'string') ids.push(comp.content);
  if (Array.isArray(comp.children)) {
    for (const item of comp.children) {
      if (typeof item === 'string') ids.push(item);
    }
  }
  if (Array.isArray(comp.tabs)) {
    for (const tab of comp.tabs) {
      if (typeof tab === 'object' && tab !== null && !Array.isArray(tab)) {
        const c = (tab as Record<string, unknown>).child;
        if (typeof c === 'string') ids.push(c);
      }
    }
  }
  return ids;
}

function buildTemplateScopeMap(
  surfaceComponents: readonly A2uiComponentNode[],
): ReadonlyMap<string, readonly string[]> {
  const byId = new Map<string, A2uiComponentNode>();
  for (const c of surfaceComponents) byId.set(c.id, c);

  const scopes = new Map<string, Set<string>>();
  const addScope = (id: string, basePath: string): void => {
    let set = scopes.get(id);
    if (!set) {
      set = new Set();
      scopes.set(id, set);
    }
    if (set.has(basePath)) return;
    set.add(basePath);
    const node = byId.get(id);
    if (!node) return;
    for (const childId of extractDirectChildIds(node)) {
      addScope(childId, basePath);
    }
  };

  for (const comp of surfaceComponents) {
    const ch = comp.children;
    if (typeof ch === 'object' && ch !== null && !Array.isArray(ch)) {
      const rec = ch as Record<string, unknown>;
      if (typeof rec.componentId === 'string' && typeof rec.path === 'string') {
        addScope(rec.componentId, normalizeVisibilityPointer(rec.path));
      }
    }
  }

  const out = new Map<string, readonly string[]>();
  for (const [id, set] of scopes.entries()) out.set(id, [...set]);
  return out;
}

/**
 * Verify that no component action payload (`event.context` or `functionCall.args`, in `action`
 * or any nested component property) references a `'host-only'` data pointer.
 *
 * Resolves template-relative `@path` bindings against enclosing template collection paths when
 * present instead of treating relative item fields as root paths. Throws
 * {@link A2uiMacroStructuralError} on any violation.
 */
export function assertActionContextExcludesHostOnly(
  components: readonly A2uiComponentNode[],
  manifest: A2uiVisibilityManifest,
  macroName?: string,
  allSurfaceComponents: readonly A2uiComponentNode[] = components,
): void {
  const hostOnlyPaths = Object.entries(manifest.paths)
    .filter(([, tier]) => tier === 'host-only')
    .map(([p]) => p);
  if (hostOnlyPaths.length === 0) return;

  const templateScopes = buildTemplateScopeMap(allSurfaceComponents);

  const checkPointer = (compId: string, candidate: string, rawRef: string): void => {
    for (const restricted of hostOnlyPaths) {
      if (pointersOverlap(candidate, restricted)) {
        throw new A2uiMacroStructuralError(
          `Action on component "${compId}" references host-only data path "${rawRef}" (restricted by "${restricted}"). Route sensitive action payloads through opaque server-minted handles instead.`,
          'A2UI_MACRO_HOST_ONLY_ACTION_LEAK',
          macroName,
          candidate,
        );
      }
    }
  };

  for (const comp of components) {
    const targets: unknown[] = [];
    collectActionPayloadTargets(comp, targets);
    const rawRefs: string[] = [];
    for (const t of targets) collectRawPathReferences(t, rawRefs);
    const enclosingBases = templateScopes.get(comp.id);

    for (const rawRef of rawRefs) {
      if (rawRef === '' || rawRef.startsWith('/')) {
        if (rawRef === '' && enclosingBases && enclosingBases.length > 0) {
          for (const base of enclosingBases) checkPointer(comp.id, base, rawRef);
        } else {
          checkPointer(comp.id, normalizeVisibilityPointer(rawRef), rawRef);
        }
      } else if (enclosingBases && enclosingBases.length > 0) {
        for (const base of enclosingBases) {
          checkPointer(comp.id, base, rawRef);
          checkPointer(comp.id, joinPointer(base, rawRef), rawRef);
        }
      } else {
        checkPointer(comp.id, normalizeVisibilityPointer(rawRef), rawRef);
      }
    }
  }
}

/**
 * Format an expansion or validation error into a structural diagnostic safe to send to an LLM.
 *
 * Emits ONLY stable error code, macro name, and structural path — NEVER raw error messages
 * or `dataModel` values that could echo canary secrets back into model context.
 */
export function formatSafeDiagnosticForModel(
  error: unknown,
  fallbackMacroName?: string,
): A2uiMacroSafeDiagnostic {
  if (error instanceof A2uiMacroError) {
    return {
      code: error.code,
      ...(error.macroName ?? fallbackMacroName
        ? { macroName: error.macroName ?? fallbackMacroName }
        : {}),
      ...(error.path !== undefined ? { path: error.path } : {}),
    };
  }
  return {
    code: 'A2UI_MACRO_EXECUTION_FAILED',
    ...(fallbackMacroName ? { macroName: fallbackMacroName } : {}),
  };
}
