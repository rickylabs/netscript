/**
 * Generate-time contract errors raised by the contribution spine.
 *
 * @module
 */

/**
 * Machine-readable codes carried by {@linkcode ContributionContractError}.
 *
 * @example Check a code
 * ```ts
 * import { CONTRIBUTION_CONTRACT_ERROR_CODES } from '@netscript/devtools-core';
 *
 * console.log(CONTRIBUTION_CONTRACT_ERROR_CODES.includes('order-out-of-range')); // true
 * ```
 */
export const CONTRIBUTION_CONTRACT_ERROR_CODES = [
  'order-out-of-range',
  'invalid-contribution-id',
  'invalid-api-major',
  'duplicate-contribution-id',
  'invalid-capacity',
  'invalid-family-window',
  'invalid-family-ref',
  'invalid-zone-window',
  'invalid-contribution',
] as const;

/**
 * One of {@linkcode CONTRIBUTION_CONTRACT_ERROR_CODES}.
 *
 * @example Branch on the code of a caught error
 * ```ts
 * import { assertContributionOrder, ContributionContractError, type ContributionContractErrorCode } from '@netscript/devtools-core';
 *
 * let code: ContributionContractErrorCode | undefined;
 * try {
 *   assertContributionOrder(500, 'workers/jobs/v1');
 * } catch (error) {
 *   if (error instanceof ContributionContractError) code = error.code;
 * }
 * console.log(code); // order-out-of-range
 * ```
 */
export type ContributionContractErrorCode = (typeof CONTRIBUTION_CONTRACT_ERROR_CODES)[number];

/**
 * A contribution broke a spine invariant. Hosts raise it at generate time; it is never clamped,
 * coerced, or silently skipped.
 *
 * @example Reject an out-of-range order hint
 * ```ts
 * import { ContributionContractError } from '@netscript/devtools-core';
 *
 * const error = new ContributionContractError(
 *   'order-out-of-range',
 *   'workers/jobs/v1 declares order 101; order must be an integer in [-100, 100]',
 *   'workers/jobs/v1',
 * );
 * console.log(error.code, error.subject);
 * ```
 */
export class ContributionContractError extends Error {
  /** Stable machine-readable code for the broken invariant. */
  readonly code: ContributionContractErrorCode;
  /** The contribution, zone, or family the error names, when one applies. */
  readonly subject?: string;

  /**
   * Create a contract error.
   *
   * @param code Stable machine-readable code for the broken invariant.
   * @param message Human-readable explanation naming the offending value.
   * @param subject The contribution, zone, or family the error names.
   */
  constructor(code: ContributionContractErrorCode, message: string, subject?: string) {
    super(message);
    this.name = 'ContributionContractError';
    this.code = code;
    this.subject = subject;
  }
}
