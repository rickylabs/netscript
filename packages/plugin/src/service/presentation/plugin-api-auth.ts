/** Authentication for project-hosted plugin APIs. */
import { join, toFileUrl } from '@std/path';
import { z } from 'zod';
import {
  type AuthenticatorPort,
  createCompositeAuthenticator,
  createInternalCredentialAuthenticator,
  loadInstallationSecret,
  type ServiceAuthPolicy,
} from '@netscript/service/auth';

const settingsSchema = z.object({
  NetScript: z.object({
    Plugins: z.record(
      z.string(),
      z.object({
        Enabled: z.boolean().optional(),
        ApiPublicReason: z.string().trim().min(1).optional(),
      }),
    ).optional(),
  }),
});

/** Project inputs for a plugin API at startup. */
export interface PluginApiHost {
  /** Host environment. Defaults to the current process. */
  readonly env?: Readonly<Record<string, string>>;
  /** Project directory for a manually launched API. */
  readonly projectRoot?: string;
  /** Loaded appsettings.json, when available. */
  readonly appsettings?: unknown;
  /** Project session verifier. Defaults to the generated auth/service.ts module. */
  readonly session?: AuthenticatorPort;
  /** Startup warning sink. */
  readonly warn?: (message: string) => void;
}

function pluginEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (
    const key of [
      'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE',
      'NETSCRIPT_PROJECT_ROOT',
      'NETSCRIPT_PLUGIN_API_AUTH',
      'NETSCRIPT_INSTALLATION_SECRET_FILE',
      'services__auth__http__0',
      'services__auth__https__0',
      'DENO_ENV',
      'NODE_ENV',
      'ASPIRE_ENVIRONMENT',
      'DOTNET_ENVIRONMENT',
    ]
  ) {
    try {
      const value = Deno.env.get(key);
      if (value !== undefined) env[key] = value;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotCapable)) throw error;
      // Never fall back to the current directory when a managed root might be hidden.
      if (
        key === 'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE' ||
        key === 'NETSCRIPT_PROJECT_ROOT' || key === 'NETSCRIPT_PLUGIN_API_AUTH'
      ) throw error;
    }
  }
  return env;
}

function readPluginPolicy(resource: string, host: PluginApiHost) {
  const env = host.env ?? pluginEnvironment();
  const bootstrap = env.NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE;
  const root = host.projectRoot ?? env.NETSCRIPT_PROJECT_ROOT;
  const file = root || !bootstrap
    ? toFileUrl(join(root ?? Deno.cwd(), 'appsettings.json'))
    : new URL('../../appsettings.json', bootstrap);
  const warn = host.warn ?? console.warn;
  let settings = host.appsettings;
  if (settings === undefined) {
    try {
      settings = JSON.parse(Deno.readTextFileSync(file));
    } catch (error) {
      if (
        !(error instanceof Deno.errors.NotFound) || root || bootstrap ||
        env.NETSCRIPT_PLUGIN_API_AUTH
      ) {
        throw error;
      }
    }
  }
  const plugins = settings === undefined
    ? undefined
    : settingsSchema.parse(settings).NetScript.Plugins;
  const reason = plugins?.[resource]?.ApiPublicReason;
  if (reason) {
    warn(`[${resource}] The API is public. ${reason}`);
    return { publicPolicy: { public: true, reason }, env, file } as const;
  }
  if (!plugins?.auth || plugins.auth.Enabled === false) {
    if (
      env.NETSCRIPT_PLUGIN_API_AUTH || env.services__auth__http__0 || env.services__auth__https__0
    ) {
      throw new Error(
        `[${resource}] Auth discovery and appsettings.json disagree. Check NetScript.Plugins.auth.`,
      );
    }
    const message = 'The API is public. Enable the auth plugin to require a session.';
    if (
      [env.DENO_ENV, env.NODE_ENV, env.ASPIRE_ENVIRONMENT, env.DOTNET_ENVIRONMENT].some(
        (value) => value?.toLowerCase() === 'production',
      )
    ) warn(`[${resource}] ${message}`);
    return { publicPolicy: { public: true, reason: message }, env, file } as const;
  }

  return { publicPolicy: undefined, env, file };
}

/**
 * Resolve the public policy for a synchronous legacy builder. Guarded projects must
 * supply an explicit policy or use the asynchronous service entrypoint.
 * @param resource Discovery name from NetScript.Plugins.
 * @returns The public policy only when project configuration allows anonymous access.
 */
export function requirePublicPluginApi(resource: string): ServiceAuthPolicy {
  const { publicPolicy } = readPluginPolicy(resource, {});
  if (!publicPolicy) {
    throw new Error('Pass an explicit auth policy or start the managed plugin service.');
  }
  return publicPolicy;
}

/**
 * Require an active session or a credential for this API when the project enables auth.
 * Missing project files, invalid settings and missing verifiers fail startup in a managed project.
 * @param resource Discovery name from NetScript.Plugins.
 * @param host Project settings and startup dependencies.
 * @returns The access policy for createPluginService.
 */
export async function resolvePluginApiAuth(
  resource: string,
  host: PluginApiHost = {},
): Promise<ServiceAuthPolicy> {
  const { publicPolicy, file, env } = readPluginPolicy(resource, host);
  if (publicPolicy) return publicPolicy;
  const secret = await loadInstallationSecret({ path: env.NETSCRIPT_INSTALLATION_SECRET_FILE });
  const session: AuthenticatorPort = host.session ??
    (await import(new URL('./auth/service.ts', file).href)).browserAuthenticator;
  if (typeof session?.authenticate !== 'function') {
    throw new Error(`[${resource}] auth/service.ts must export browserAuthenticator.`);
  }
  return {
    authn: {
      protect: ['/'],
      allowAnonymous: ['/health', '/health/live', '/health/ready'].flatMap((path) => [
        { method: 'GET' as const, path },
        { method: 'HEAD' as const, path },
      ]),
      authenticator: createCompositeAuthenticator([
        createInternalCredentialAuthenticator({ secret, service: resource }),
        session,
      ]),
    },
  };
}
