/** Preserve Deno permission checks and avoid Node imports in browser-facing subpaths. */
export function readRuntimeEnv(name: string): string | undefined {
  if (typeof Deno !== 'undefined') return Deno.env.get(name);
  // A hidden Deno global also breaks lazy initialization of its process shim.
  if (typeof window !== 'undefined' || globalThis.navigator?.userAgent?.startsWith('Deno/')) return;
  const host = globalThis as {
    process?: {
      versions?: { node?: string; deno?: string };
      env?: Record<string, string | undefined>;
    };
  };
  let runtime;
  try {
    runtime = host.process;
  } catch {
    return;
  }
  if (!runtime?.versions?.node || runtime.versions.deno) return;
  return runtime.env?.[name];
}
