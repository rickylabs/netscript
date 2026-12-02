/**
 * Data-isolation visibility manifest, outbound boundary filtering, `action.context` guard,
 * and canary-safe diagnostic formatting for A2UI macros.
 *
 * Enforces RFC 0014 §4 data-isolation invariants:
 * - Any surface containing `'host-only'` (or non-`'model-visible'`) paths locks `sendDataModel: false`.
 * - `action.context` bindings pointing into `'host-only'` paths are rejected at expansion time.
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

function collectPathReferences(value: unknown, out: string[]): void {
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) collectPathReferences(item, out);
    return;
  }
  const rec = value as Record<string, unknown>;
  if (Object.hasOwn(rec, '@path') && typeof rec['@path'] === 'string') {
    out.push(normalizeVisibilityPointer(rec['@path']));
  }
  for (const v of Object.values(rec)) {
    collectPathReferences(v, out);
  }
}

/**
 * Verify that no component `action.event.context` (or `action.functionCall.args`) references
 * a `'host-only'` data pointer. Throws {@link A2uiMacroStructuralError} on any violation.
 */
export function assertActionContextExcludesHostOnly(
  components: readonly A2uiComponentNode[],
  manifest: A2uiVisibilityManifest,
  macroName?: string,
): void {
  const hostOnlyPaths = Object.entries(manifest.paths)
    .filter(([, tier]) => tier === 'host-only')
    .map(([p]) => p);
  if (hostOnlyPaths.length === 0) return;

  for (const comp of components) {
    const action = comp.action;
    if (typeof action !== 'object' || action === null || Array.isArray(action)) continue;
    const rec = action as Record<string, unknown>;
    const targets: unknown[] = [];
    if (typeof rec.event === 'object' && rec.event !== null && !Array.isArray(rec.event)) {
      targets.push((rec.event as Record<string, unknown>).context);
    }
    if (
      typeof rec.functionCall === 'object' && rec.functionCall !== null &&
      !Array.isArray(rec.functionCall)
    ) {
      targets.push((rec.functionCall as Record<string, unknown>).args);
    }
    const refs: string[] = [];
    for (const t of targets) collectPathReferences(t, refs);
    for (const ref of refs) {
      for (const restricted of hostOnlyPaths) {
        if (pointersOverlap(ref, restricted)) {
          throw new A2uiMacroStructuralError(
            `Action on component "${comp.id}" references host-only data path "${ref}" (restricted by "${restricted}"). Route sensitive action payloads through opaque server-minted handles instead.`,
            'A2UI_MACRO_HOST_ONLY_ACTION_LEAK',
            macroName,
            ref,
          );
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
