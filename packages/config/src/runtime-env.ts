/**
 * Cross-runtime environment, args, and filesystem error helpers for `@netscript/config`.
 *
 * Preserves Deno `--allow-env` permission checks on Deno while falling back to
 * `process.env` / `process.argv` on Node and Bun without pulling Node shims
 * into browser bundles or hidden-Deno sandboxes.
 */

interface ProcessLike {
  readonly versions?: {
    readonly node?: string;
    readonly bun?: string;
    readonly deno?: string;
  };
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly argv?: readonly string[];
}

function getNodeOrBunProcess(): ProcessLike | undefined {
  if (typeof window !== 'undefined' || globalThis.navigator?.userAgent?.startsWith('Deno/')) {
    return undefined;
  }
  const host = globalThis as { process?: ProcessLike };
  let runtime: ProcessLike | undefined;
  try {
    runtime = host.process;
  } catch {
    return undefined;
  }
  if ((!runtime?.versions?.node && !runtime?.versions?.bun) || runtime.versions?.deno) {
    return undefined;
  }
  return runtime;
}

/** Read an environment variable across Deno, Node, and Bun. */
export function readRuntimeEnv(name: string): string | undefined {
  if (typeof Deno !== 'undefined') return Deno.env.get(name);
  return getNodeOrBunProcess()?.env?.[name];
}

/** Read CLI arguments across Deno, Node, and Bun. */
export function readRuntimeArgs(): readonly string[] {
  if (typeof Deno !== 'undefined') return Deno.args;
  return getNodeOrBunProcess()?.argv?.slice(2) ?? [];
}

/** Detect missing-file errors across Deno and Node/Bun `node:fs` APIs. */
export function isNotFoundError(error: unknown): boolean {
  if (typeof Deno !== 'undefined' && error instanceof Deno.errors.NotFound) {
    return true;
  }
  return typeof error === 'object' && error !== null && 'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT';
}
