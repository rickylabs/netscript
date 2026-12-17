/** Preserve Deno permission checks and avoid Node imports in browser-facing subpaths. */
export function readRuntimeEnv(name: string): string | undefined {
  if (typeof Deno !== 'undefined') return Deno.env.get(name);
  const runtime = (globalThis as {
    process?: { versions?: { node?: string }; env?: Record<string, string | undefined> };
  }).process;
  return runtime?.versions?.node ? runtime.env?.[name] : undefined;
}
