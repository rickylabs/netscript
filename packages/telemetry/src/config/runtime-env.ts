interface NodeOrBunProcess {
  readonly versions?: {
    readonly node?: string;
    readonly bun?: string;
    readonly deno?: string;
  };
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function getNodeOrBunEnv(): Readonly<Record<string, string | undefined>> | undefined {
  // A hidden Deno global also breaks lazy initialization of its process shim.
  if (typeof window !== 'undefined' || globalThis.navigator?.userAgent?.startsWith('Deno/')) {
    return undefined;
  }
  const host = globalThis as { process?: NodeOrBunProcess };
  let runtime: NodeOrBunProcess | undefined;
  try {
    runtime = host.process;
  } catch {
    return undefined;
  }
  if ((!runtime?.versions?.node && !runtime?.versions?.bun) || runtime.versions?.deno) {
    return undefined;
  }
  return runtime.env;
}

/** Preserve Deno permission checks and avoid Node imports in browser-facing subpaths. */
export function readRuntimeEnv(name: string): string | undefined {
  if (typeof Deno !== 'undefined') return Deno.env.get(name);
  return getNodeOrBunEnv()?.[name];
}

/** Return a copy of the process environment across Deno, Node, and Bun. */
export function readRuntimeEnvObject(): Record<string, string> {
  if (typeof Deno !== 'undefined') return Deno.env.toObject();
  const env = getNodeOrBunEnv();
  if (!env) return {};
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
