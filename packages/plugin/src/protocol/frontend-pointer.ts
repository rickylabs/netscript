import { z } from 'zod';
import { isSafeExportPath } from './export-path.ts';

/** Frontend framework a frontend contribution pointer may name. */
export type FrontendFramework = 'fresh';

/** Frontend frameworks accepted by {@linkcode validateFrontendPointerAtGenerateTime}. */
export const FRONTEND_FRAMEWORKS: readonly FrontendFramework[] = Object.freeze(['fresh']);

/**
 * Pointer from a plugin to the package export that holds its frontend contributions.
 *
 * The pointer carries no contract family or major. The host reads those from the contribution
 * envelopes the pointed-to module exports, so the handshake is declared once, in that module.
 */
export interface FrontendContributionPointer {
  /** Relative package export path, such as `./frontend`. */
  readonly export: string;
  /** Frontend framework the pointed-to module targets. */
  readonly framework: FrontendFramework;
}

/** Error code reported for a frontend pointer that fails validation. */
export const FRONTEND_POINTER_INVALID = 'FRONTEND_POINTER_INVALID' as const;

/** One validation issue found in a frontend contribution pointer. */
export interface FrontendPointerIssue {
  /** Dot-separated path to the invalid value, rooted at `frontend`. */
  readonly path: string;
  /** Human-readable validation failure. */
  readonly message: string;
}

/** Structured failure for a frontend contribution pointer, naming the declaring plugin. */
export interface FrontendPointerValidationError {
  /** Stable error code. */
  readonly code: typeof FRONTEND_POINTER_INVALID;
  /** Name of the plugin that declared the pointer. */
  readonly pluginName: string;
  /** Human-readable failure summary naming the plugin. */
  readonly message: string;
  /** Every issue found in the pointer. */
  readonly issues: readonly FrontendPointerIssue[];
}

/** Result of parsing one frontend contribution pointer value. */
export type FrontendPointerParseResult =
  | { readonly ok: true; readonly pointer: FrontendContributionPointer }
  | { readonly ok: false; readonly error: FrontendPointerValidationError };

/**
 * Result of validating the `frontend` block of a manifest.
 *
 * `pointer` is `null` when the manifest declares no frontend pointer; absence is not an error.
 */
export type FrontendPointerValidationResult =
  | { readonly ok: true; readonly pointer: FrontendContributionPointer | null }
  | { readonly ok: false; readonly error: FrontendPointerValidationError };

const PERCENT_ENCODED_DELIMITER = /%(?:2e|2f|5c|00)/i;

const frontendPointerSchema = z.object({
  export: z.string().min(1).refine(
    (value) => isSafeExportPath(value) && !PERCENT_ENCODED_DELIMITER.test(value),
    {
      message:
        'Expected a relative package export path such as "./frontend" without traversal or encoded delimiters.',
    },
  ),
  framework: z.literal('fresh', { message: 'Expected framework "fresh".' }),
}).strict();

/**
 * Validate a frontend contribution pointer value.
 *
 * The pointer must be exactly `{ export, framework: 'fresh' }`: unknown keys are rejected, and
 * `export` must be a relative package subpath that cannot escape the package (no absolute path, no
 * `..` segment, no backslash, no NUL byte, no percent-encoded delimiter).
 *
 * @example
 * ```ts
 * import { parseFrontendContributionPointer } from '@netscript/plugin/protocol';
 *
 * const result = parseFrontendContributionPointer(
 *   { export: './frontend', framework: 'fresh' },
 *   '@acme/plugin-crons',
 * );
 * if (result.ok) console.log(result.pointer.export); // './frontend'
 * ```
 */
export function parseFrontendContributionPointer(
  value: unknown,
  pluginName: string,
): FrontendPointerParseResult {
  const parsed = frontendPointerSchema.safeParse(value);
  if (parsed.success) {
    return { ok: true, pointer: Object.freeze({ ...parsed.data }) };
  }
  const issues = parsed.error.issues.map((issue) => ({
    path: ['frontend', ...issue.path.map(String)].join('.'),
    message: issue.code === 'unrecognized_keys'
      ? `Unknown frontend pointer key(s): ${issue.keys.join(', ')}.`
      : issue.message,
  }));
  return {
    ok: false,
    error: {
      code: FRONTEND_POINTER_INVALID,
      pluginName,
      message: `Plugin "${pluginName}" declares an invalid frontend pointer.`,
      issues,
    },
  };
}

/**
 * Validate the `frontend` block of a raw installer manifest at generate time.
 *
 * The installer manifest parses this block without validating it, so an older host ignores it
 * and a malformed block never fails the whole manifest parse. Hosts call this function when they
 * generate plugin output; a malformed block is then an error that names the plugin.
 *
 * @example
 * ```ts
 * import { validateFrontendPointerAtGenerateTime } from '@netscript/plugin/protocol';
 *
 * const result = validateFrontendPointerAtGenerateTime(
 *   { name: '@acme/plugin-crons', frontend: { export: './frontend', framework: 'fresh' } },
 *   '@acme/plugin-crons',
 * );
 * if (!result.ok) throw new Error(result.error.message);
 * ```
 */
export function validateFrontendPointerAtGenerateTime(
  manifest: unknown,
  pluginName: string,
): FrontendPointerValidationResult {
  if (manifest === null || typeof manifest !== 'object' || !Object.hasOwn(manifest, 'frontend')) {
    return { ok: true, pointer: null };
  }
  const value = Reflect.get(manifest, 'frontend');
  if (value === undefined) {
    return { ok: true, pointer: null };
  }
  return parseFrontendContributionPointer(value, pluginName);
}
