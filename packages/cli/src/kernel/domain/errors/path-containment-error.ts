import { ExitCode } from '../errors.ts';
import { CliExitError } from './cli-exit-error.ts';

/**
 * Why a path was refused by the shared path-containment resolver.
 *
 * - `invalid` — empty, or contains a NUL byte.
 * - `absolute` — an absolute path where a root-relative path is required.
 * - `escape` — lexically resolves outside its root (or alias directory), or to the root itself.
 * - `link-escape` — lexically inside, but a symbolic link moves its physical location outside.
 * - `unresolved` — its physical location cannot be determined, for example a dangling link.
 */
export type PathContainmentViolation =
  | 'invalid'
  | 'absolute'
  | 'escape'
  | 'link-escape'
  | 'unresolved';

/** A contributed path that does not resolve strictly inside the root it must stay within. */
export class PathContainmentError extends CliExitError {
  /** A refused path means the manifest or registry that declared it is invalid configuration. */
  override readonly exitCode: number = ExitCode.CONFIG_INVALID;
  /** Root, or alias directory, the path had to stay inside. */
  readonly root: string;
  /** Path exactly as it was supplied. */
  readonly target: string;
  /** Rule the path broke. */
  readonly violation: PathContainmentViolation;

  constructor(
    violation: PathContainmentViolation,
    root: string,
    target: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause, context: { root, target, violation } });
    this.root = root;
    this.target = target;
    this.violation = violation;
  }
}
