/**
 * Backend-surface verification for app-owned frontend starter resources.
 *
 * A starter resource may only call procedures and contracts the owning plugin actually exposes;
 * it must never fabricate backend procedures, routes, tables, or services.
 *
 * @module
 */

import { artifactText, type ScaffoldArtifact } from '../item/artifact.ts';

/** Inputs for {@link validateStarterProcedures}. */
export interface ValidateStarterProceduresOptions {
  /** Published plugin package name. */
  readonly pluginName: string;
  /** Short plugin kind (for example `'ai'`). */
  readonly pluginKind: string;
  /** Starter resource name (for example `'chat-route'`). */
  readonly resourceName: string;
  /**
   * Authoritative backend procedures declared as required by the starter resource.
   *
   * Every entry in this list must exist on `exposedProcedures` or validation fails closed.
   */
  readonly requiredProcedures?: readonly string[];
  /** Backend procedure names actually exposed by the plugin's contract surface. */
  readonly exposedProcedures: readonly string[];
  /**
   * Optional emitted artifacts subjected to heuristic body scanning for gateway invocations
   * (`/api/plugins/<kind>/<procedure>` and `${pluginApi(...)}/<procedure>`).
   */
  readonly artifacts?: readonly ScaffoldArtifact[];
}

/** Result of validating that a starter only references procedures its plugin exposes. */
export type StarterProcedureValidationResult =
  | { readonly ok: true }
  | {
    readonly ok: false;
    /** Procedure identifiers referenced by the starter that the plugin does not expose. */
    readonly fabricatedProcedures: readonly string[];
    /** Authoritative procedure names exposed by the plugin. */
    readonly exposedProcedures: readonly string[];
    /** Human-readable refusal message naming the plugin, resource, and fabricated procedures. */
    readonly message: string;
  };

const PLUGIN_GATEWAY_PATH_PATTERN = /\/api\/plugins\/([A-Za-z0-9_-]+)\/([A-Za-z0-9._-]+)/g;
const PLUGIN_API_TEMPLATE_PATTERN = /\$\{\s*pluginApi\([^)]*\)\s*\}\/([A-Za-z0-9._-]+)/g;

/**
 * Verify that a starter resource only references backend procedures exposed by its plugin.
 *
 * Declared `requiredProcedures` are the authoritative contract requirement: every declared name
 * must match an exposed procedure on the plugin. The artifact body scan for literal
 * `/api/plugins/<kind>/<procedure>` and `${pluginApi(...)}/<procedure>` references is a
 * complementary heuristic guard against accidental fabricated calls in starter templates.
 *
 * @param options Plugin surface and starter declarations/artifacts to verify.
 * @returns `{ ok: true }` when every referenced procedure exists, or a refusal listing each
 * fabricated procedure.
 */
export function validateStarterProcedures(
  options: ValidateStarterProceduresOptions,
): StarterProcedureValidationResult {
  const exposedList = [
    ...new Set(options.exposedProcedures.map((name) => name.trim()).filter(Boolean)),
  ]
    .sort();
  const exposedLookup = new Set<string>();
  const kindPrefix = `${options.pluginKind}.`;
  for (const name of exposedList) {
    exposedLookup.add(name);
    if (name.startsWith(kindPrefix)) {
      exposedLookup.add(name.slice(kindPrefix.length));
    } else {
      exposedLookup.add(`${kindPrefix}${name}`);
    }
  }

  const fabricated = new Set<string>();

  for (const rawProcedure of options.requiredProcedures ?? []) {
    const procedure = rawProcedure.trim();
    if (procedure.length === 0) {
      fabricated.add('<empty>');
      continue;
    }
    if (!matchesExposed(procedure, kindPrefix, exposedLookup)) {
      fabricated.add(procedure);
    }
  }

  for (const artifact of options.artifacts ?? []) {
    const text = artifactText(artifact);
    for (const match of text.matchAll(PLUGIN_GATEWAY_PATH_PATTERN)) {
      const targetMount = match[1];
      const procedure = match[2];
      if (
        targetMount === options.pluginKind && !matchesExposed(procedure, kindPrefix, exposedLookup)
      ) {
        fabricated.add(procedure);
      }
    }
    for (const match of text.matchAll(PLUGIN_API_TEMPLATE_PATTERN)) {
      const procedure = match[1];
      if (!matchesExposed(procedure, kindPrefix, exposedLookup)) {
        fabricated.add(procedure);
      }
    }
  }

  if (fabricated.size === 0) {
    return { ok: true };
  }

  const fabricatedProcedures = [...fabricated].sort();
  const exposedSummary = exposedList.length > 0 ? exposedList.join(', ') : '(none)';
  return {
    ok: false,
    fabricatedProcedures,
    exposedProcedures: exposedList,
    message:
      `Starter resource "${options.resourceName}" in ${options.pluginName} references unexposed ` +
      `procedure(s): ${fabricatedProcedures.join(', ')}. Exposed procedures: ${exposedSummary}.`,
  };
}

function matchesExposed(
  procedure: string,
  kindPrefix: string,
  exposedLookup: ReadonlySet<string>,
): boolean {
  if (exposedLookup.has(procedure)) return true;
  if (procedure.startsWith(kindPrefix)) {
    return exposedLookup.has(procedure.slice(kindPrefix.length));
  }
  return false;
}
