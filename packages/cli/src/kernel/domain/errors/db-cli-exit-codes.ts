/**
 * @module kernel/domain/errors/db-cli-exit-codes
 *
 * Canonical process exit codes for NetScript database CLI commands.
 */

import { CliExitError } from './cli-exit-error.ts';

/** Canonical exit codes for `netscript db *` and `netscript plugin db *` commands. */
export const DB_CLI_EXIT_CODES = {
  /** Command succeeded cleanly or applied requested changes. */
  OK: 0,
  /** Unexpected internal failure. */
  INTERNAL_ERROR: 1,
  /** Typed `DbError` operational/policy refusal or invalid CLI invocation. */
  POLICY_OR_USAGE_ERROR: 2,
  /** Interactive confirmation declined by the operator. */
  CONFIRMATION_ABORTED: 3,
  /** Read-only inspection completed and reported findings or drift. */
  FINDINGS: 4,
} as const;

/** Union of canonical database CLI exit codes. */
export type DbCliExitCode = (typeof DB_CLI_EXIT_CODES)[keyof typeof DB_CLI_EXIT_CODES];

/** Typed exit error carrying a canonical DB CLI exit code and optional silent-JSON flag. */
export class DbCliExitError extends CliExitError {
  override readonly exitCode: DbCliExitCode;

  /**
   * When `true`, structured output was already written to stdout (for example in `--json` mode)
   * and top-level CLI error handling must not print duplicate text.
   */
  readonly silent: boolean;

  constructor(
    exitCode: DbCliExitCode,
    message: string,
    options: {
      readonly cause?: unknown;
      readonly context?: Readonly<Record<string, unknown>>;
      readonly silent?: boolean;
    } = {},
  ) {
    super(message, options);
    this.exitCode = exitCode;
    this.silent = options.silent ?? false;
  }
}
