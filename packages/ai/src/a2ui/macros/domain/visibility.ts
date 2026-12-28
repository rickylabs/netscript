/**
 * Data-isolation visibility manifest, outbound boundary filtering, `action.context` guard,
 * and canary-safe diagnostic formatting for A2UI macros.
 *
 * Enforces NetScript A2UI macro data-isolation invariants:
 * - Any surface containing `'host-only'` (or non-`'model-visible'`) paths locks `sendDataModel: false`.
 * - Outbound bindings referencing `'host-only'` paths are rejected across all components and calls.
 * - Outbound model/guest boundaries serialize ONLY paths explicitly allowed for that tier.
 * - Model-facing diagnostics emit structural code/path ONLY — never raw `dataModel` values.
 *
 * @module
 */

import { resolveJsonPointer } from '../../domain/json-pointer.ts';
import { applyDataModelUpdate } from '../../domain/schema/data-model.ts';
import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';
import {
  buildTemplateScopeMap,
  joinVisibilityPointer,
  normalizeVisibilityPointer,
} from './template-scopes.ts';
import {
  type A2uiDataVisibility,
  A2uiMacroError,
  type A2uiMacroSafeDiagnostic,
  A2uiMacroStructuralError,
  type A2uiVisibilityManifest,
} from './types.ts';
import {
  collectCatalogUrlPropNames,
  type ComponentOutboundInspection,
  DEFAULT_LOCAL_SAFE_FUNCTIONS,
  inspectComponentOutboundBindings,
  type LocalFunctionCatalogIndex,
} from './visibility-scan.ts';

export { normalizeVisibilityPointer };

const ARRAY_INDEX_OR_APPEND_RE = /^(?:-|0|[1-9]\d*)$/;

function splitPointerSegments(normalized: string): readonly string[] {
  return normalized === '/' ? [] : normalized.slice(1).split('/');
}

/**
 * Check whether two normalized JSON Pointers overlap (same path, ancestor, descendant, or
 * RFC 6901 `-` array-append segment matching any concrete numeric array index).
 */
export function pointersOverlap(a: string, b: string): boolean {
  const na = normalizeVisibilityPointer(a);
  const nb = normalizeVisibilityPointer(b);
  if (na === '/' || nb === '/') return true;
  if (na === nb) return true;
  const segA = splitPointerSegments(na);
  const segB = splitPointerSegments(nb);
  const minLen = Math.min(segA.length, segB.length);
  for (let i = 0; i < minLen; i++) {
    const sa = segA[i]!;
    const sb = segB[i]!;
    if (sa === sb) continue;
    if (sa === '-' && ARRAY_INDEX_OR_APPEND_RE.test(sb)) continue;
    if (sb === '-' && ARRAY_INDEX_OR_APPEND_RE.test(sa)) continue;
    return false;
  }
  return true;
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
  const excludedPaths = Object.entries(manifest.paths)
    .filter(([, tier]) => boundary === 'model' ? tier !== 'model-visible' : tier === 'host-only')
    .map(([p]) => p);

  if (typeof dataModel !== 'object' || dataModel === null || Array.isArray(dataModel)) {
    return {};
  }
  const sourceModel = dataModel as Readonly<Record<string, unknown>>;
  let projected: Readonly<Record<string, unknown>> = {};
  for (const [pointer, tier] of Object.entries(manifest.paths)) {
    if (tier !== requiredTier) continue;
    if (excludedPaths.some((ep) => ep !== pointer && pointersOverlap(pointer, ep))) continue;
    const resolved = resolveJsonPointer(sourceModel, pointer);
    if (resolved !== undefined) {
      projected = applyDataModelUpdate(projected, pointer, structuredClone(resolved));
    }
  }
  return projected;
}

/**
 * Verify that an already-extracted {@link ComponentOutboundInspection} (such as from
 * `callRendererFunction.callFunction`) does not reference any non-`'model-visible'` pointer
 * (`'host-only'` or `'guest-readable'`).
 */
export function assertOutboundInspectionExcludesHostOnly(
  targetLabel: string,
  inspection: ComponentOutboundInspection,
  manifest: A2uiVisibilityManifest,
  macroName?: string,
  enclosingBases?: readonly string[],
): void {
  const restrictedPaths = Object.entries(manifest.paths)
    .filter(([, tier]) => tier !== 'model-visible')
    .map(([p]) => p);
  if (restrictedPaths.length === 0) return;

  if (inspection.opaqueLeakReasons.length > 0) {
    throw new A2uiMacroStructuralError(
      `Outbound payload on "${targetLabel}" uses an unverified dynamic template (${
        inspection.opaqueLeakReasons[0]
      }) on a surface with restricted (host-only/guest-readable) data.`,
      'A2UI_MACRO_HOST_ONLY_ACTION_LEAK',
      macroName,
      `/${targetLabel}`,
    );
  }

  const checkPointer = (candidate: string, rawRef: string): void => {
    for (const restricted of restrictedPaths) {
      if (pointersOverlap(candidate, restricted)) {
        const tier = manifest.paths[restricted] ?? 'host-only';
        throw new A2uiMacroStructuralError(
          `Action or outbound URL on component "${targetLabel}" references ${tier} data path "${rawRef}" (restricted by "${restricted}"). Route sensitive payloads through opaque server-minted handles instead.`,
          'A2UI_MACRO_HOST_ONLY_ACTION_LEAK',
          macroName,
          candidate,
        );
      }
    }
  };

  for (const rawRef of inspection.rawRefs) {
    if (rawRef.startsWith('/')) {
      checkPointer(normalizeVisibilityPointer(rawRef), rawRef);
      continue;
    }
    checkPointer(normalizeVisibilityPointer(rawRef), rawRef);
    if (enclosingBases && enclosingBases.length > 0) {
      for (const base of enclosingBases) {
        checkPointer(base, rawRef);
        if (rawRef !== '') checkPointer(joinVisibilityPointer(base, rawRef), rawRef);
      }
    }
  }
}

/**
 * Verify that no component outbound payload (`event`, `functionCall`, `openUrl`, media URL props,
 * `formatString` `${...}` interpolations, or undeclared/foreign `@call` arguments) references a
 * non-`'model-visible'` (`'host-only'` or `'guest-readable'`) data pointer.
 * Mirrors `resolveJsonPointer` scope-chain + root-fallback semantics.
 */
export function assertActionContextExcludesHostOnly(
  components: readonly A2uiComponentNode[],
  manifest: A2uiVisibilityManifest,
  macroName?: string,
  allSurfaceComponents: readonly A2uiComponentNode[] = components,
  declaredLocalFunctions: LocalFunctionCatalogIndex | ReadonlySet<string> =
    DEFAULT_LOCAL_SAFE_FUNCTIONS,
  catalogs?: readonly A2uiCatalogDefinition[],
): void {
  const hasRestricted = Object.values(manifest.paths).some((tier) => tier !== 'model-visible');
  if (!hasRestricted) return;

  const templateScopes = buildTemplateScopeMap(allSurfaceComponents, catalogs);
  const extraUrlProps = collectCatalogUrlPropNames(catalogs);
  for (const comp of components) {
    const inspection = inspectComponentOutboundBindings(
      comp,
      declaredLocalFunctions,
      extraUrlProps,
    );
    assertOutboundInspectionExcludesHostOnly(
      comp.id,
      inspection,
      manifest,
      macroName,
      templateScopes.get(comp.id),
    );
  }
}

/**
 * Format an expansion or validation error into a structural diagnostic safe to send to an LLM.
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
