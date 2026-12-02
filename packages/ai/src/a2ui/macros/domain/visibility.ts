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
import {
  DEFAULT_LOCAL_SAFE_FUNCTIONS,
  inspectComponentOutboundBindings,
} from './visibility-scan.ts';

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

const MAX_TEMPLATE_CHAIN_DEPTH = 16;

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

function extractTemplateChildren(
  comp: A2uiComponentNode,
): readonly { readonly componentId: string; readonly path: string }[] {
  const out: Array<{ readonly componentId: string; readonly path: string }> = [];
  for (const [k, v] of Object.entries(comp)) {
    if (k === 'id' || k === 'component' || k === '@catalogId') continue;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const rec = v as Record<string, unknown>;
      if (typeof rec.componentId === 'string' && typeof rec.path === 'string') {
        out.push({ componentId: rec.componentId, path: rec.path });
      }
    }
  }
  return out;
}

function buildTemplateScopeMap(
  surfaceComponents: readonly A2uiComponentNode[],
): ReadonlyMap<string, readonly string[]> {
  const byId = new Map<string, A2uiComponentNode>();
  for (const c of surfaceComponents) byId.set(c.id, c);

  const scopes = new Map<string, Set<string>>();
  const queue: Array<{ readonly id: string; readonly basePath: string }> = [];

  const enqueue = (id: string, rawBasePath: string): void => {
    const normalized = normalizeVisibilityPointer(rawBasePath);
    const depth = normalized === '/' ? 0 : normalized.slice(1).split('/').length;
    const bounded = depth > MAX_TEMPLATE_CHAIN_DEPTH ? '/' : normalized;
    let set = scopes.get(id);
    if (!set) {
      set = new Set();
      scopes.set(id, set);
    }
    if (set.has(bounded)) return;
    set.add(bounded);
    queue.push({ id, basePath: bounded });
  };

  for (const comp of surfaceComponents) {
    for (const tpl of extractTemplateChildren(comp)) {
      enqueue(tpl.componentId, tpl.path);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const { id, basePath } = queue[head]!;
    const node = byId.get(id);
    if (!node) continue;
    for (const childId of extractDirectChildIds(node)) {
      enqueue(childId, basePath);
    }
    for (const tpl of extractTemplateChildren(node)) {
      // Nested templates inherit enclosing outer scopes (resolveJsonPointer walks outward to root).
      enqueue(tpl.componentId, basePath);
      if (!tpl.path.startsWith('/')) {
        enqueue(tpl.componentId, joinPointer(basePath, tpl.path));
      }
    }
  }

  const out = new Map<string, readonly string[]>();
  for (const [id, set] of scopes.entries()) out.set(id, [...set]);
  return out;
}

/**
 * Verify that no component outbound payload (`event.context`, `event.userMessage`,
 * `functionCall.args`, `openUrl`, `formatString` `${...}` interpolations, or undeclared remote
 * `@call` arguments) references a `'host-only'` data pointer.
 *
 * Mirrors `resolveJsonPointer` scope-chain + root-fallback semantics so relative bindings inside
 * templates (including nested templates) are checked against every enclosing scope AND root.
 * Throws {@link A2uiMacroStructuralError} on any violation.
 */
export function assertActionContextExcludesHostOnly(
  components: readonly A2uiComponentNode[],
  manifest: A2uiVisibilityManifest,
  macroName?: string,
  allSurfaceComponents: readonly A2uiComponentNode[] = components,
  declaredLocalFunctions: ReadonlySet<string> = DEFAULT_LOCAL_SAFE_FUNCTIONS,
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
    const inspection = inspectComponentOutboundBindings(comp, declaredLocalFunctions);
    if (inspection.opaqueLeakReasons.length > 0) {
      throw new A2uiMacroStructuralError(
        `Action on component "${comp.id}" uses an unverified dynamic template (${
          inspection.opaqueLeakReasons[0]
        }) on a surface with host-only data.`,
        'A2UI_MACRO_HOST_ONLY_ACTION_LEAK',
        macroName,
        `/${comp.id}`,
      );
    }
    const enclosingBases = templateScopes.get(comp.id);

    for (const rawRef of inspection.rawRefs) {
      if (rawRef.startsWith('/')) {
        checkPointer(comp.id, normalizeVisibilityPointer(rawRef), rawRef);
        continue;
      }
      // Relative pointers (including "") resolve from innermost scope outward AND fall back to root.
      checkPointer(comp.id, normalizeVisibilityPointer(rawRef), rawRef);
      if (enclosingBases && enclosingBases.length > 0) {
        for (const base of enclosingBases) {
          checkPointer(comp.id, base, rawRef);
          if (rawRef !== '') checkPointer(comp.id, joinPointer(base, rawRef), rawRef);
        }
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
