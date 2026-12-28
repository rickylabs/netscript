import { readRuntimeEnv } from './runtime-env.ts';

/** The variable that NetScript sets when it starts a project for development. */
const SIGN = 'NETSCRIPT_ENV';

/** Variables that a host uses to name its environment. Each one can veto the sign. */
const HOSTS = [
  'DENO_ENV',
  'NODE_ENV',
  'ASPIRE_ENVIRONMENT',
  'DOTNET_ENVIRONMENT',
  'ASPNETCORE_ENVIRONMENT',
] as const;

function read(name: string): string | undefined {
  // Asking for a permission would stop an unattended process at a prompt.
  if (
    typeof Deno !== 'undefined' &&
    Deno.permissions.querySync({ name: 'env', variable: name }).state !== 'granted'
  ) {
    throw new TypeError('This process may not read its environment name.');
  }
  return readRuntimeEnv(name)?.trim().toLowerCase();
}

/**
 * Return whether NetScript started this process for development.
 *
 * `NETSCRIPT_ENV` must be `development`. The AppHost of a NetScript project sets it for a local run.
 * `DENO_ENV`, `NODE_ENV`, `ASPIRE_ENVIRONMENT`, `DOTNET_ENVIRONMENT` and `ASPNETCORE_ENVIRONMENT`
 * must be unset, empty or `development` too. A missing sign, another name and a variable that the
 * process may not read all return `false`.
 *
 * @example
 * ```ts
 * import { isDevelopmentRun } from "@netscript/telemetry/config";
 *
 * const detail = isDevelopmentRun() ? "full" : "minimal";
 * ```
 */
export function isDevelopmentRun(): boolean {
  try {
    return read(SIGN) === 'development' &&
      HOSTS.every((name) => (read(name) || 'development') === 'development');
  } catch {
    return false;
  }
}
