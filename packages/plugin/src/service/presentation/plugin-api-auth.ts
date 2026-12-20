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
  const env = host.env ?? Deno.env.toObject();
  const bootstrap = env.NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE;
  const root = host.projectRoot ?? env.NETSCRIPT_PROJECT_ROOT;
  const file = root || !bootstrap
    ? toFileUrl(join(root ?? Deno.cwd(), 'appsettings.json'))
    : new URL('../../appsettings.json', bootstrap);
  const warn = host.warn ?? console.warn;
  let settings = host.appsettings;
  if (settings === undefined) {
    try {
      settings = JSON.parse(await Deno.readTextFile(file));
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
    return { public: true, reason };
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
    return { public: true, reason: message };
  }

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
