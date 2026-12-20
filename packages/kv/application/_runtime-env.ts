/**
 * Cross-runtime environment variable reader for `@netscript/kv`.
 *
 * Preserves Deno `--allow-env` permission checks on Deno while falling back to
 * `process.env` on Node and Bun without pulling Node shims into browser bundles
 * or hidden-Deno sandboxes.
 */
export function readKvRuntimeEnv(name: string): string | undefined {
  if (typeof Deno !== 'undefined') return Deno.env.get(name);
  if (typeof window !== 'undefined' || globalThis.navigator?.userAgent?.startsWith('Deno/')) {
    return undefined;
  }
  const host = globalThis as {
    process?: {
      versions?: { node?: string; bun?: string; deno?: string };
      env?: Readonly<Record<string, string | undefined>>;
    };
  };
  let runtime;
  try {
    runtime = host.process;
  } catch {
    return undefined;
  }
  if ((!runtime?.versions?.node && !runtime?.versions?.bun) || runtime.versions?.deno) {
    return undefined;
  }
  return runtime.env?.[name];
}
