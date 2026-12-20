import { deriveInternalCredential } from './internal-credential.ts';
import { INSTALLATION_SECRET_FILE_ENV, loadInstallationSecret } from './installation-secret.ts';

function optionalEnv(name: string): string | undefined {
  if (typeof Deno === 'undefined' || !Deno.env) return undefined;
  try {
    return Deno.env.get(name);
  } catch (error) {
    if (error instanceof Deno.errors.NotCapable) return undefined;
    throw error;
  }
}

/** Whether this backend's AppHost registered the service as a guarded plugin API. */
export function isGuardedPluginApi(service: string): boolean {
  return service.length > 0 &&
    optionalEnv('NETSCRIPT_PLUGIN_API_AUTH')?.split(',').includes(service) === true;
}

// Keep one credential per backend target. A rejected promise must not poison later requests.
const credentials = new Map<string, { path: string; bearer: Promise<string> }>();

async function bearerFor(service: string, path: string): Promise<string> {
  const current = credentials.get(service);
  if (current?.path === path) return current.bearer;
  const bearer = loadInstallationSecret({ path }).then((secret) =>
    deriveInternalCredential(secret, service)
  );
  credentials.set(service, { path, bearer });
  try {
    return await bearer;
  } catch (error) {
    if (credentials.get(service)?.bearer === bearer) credentials.delete(service);
    throw error;
  }
}

/**
 * Attach a service-scoped credential only to a registered, discovered backend destination.
 * An explicit Authorization header always takes precedence.
 * @param service AppHost resource name.
 * @param url Resolved destination.
 * @param headers Existing request headers.
 * @returns Headers for one backend request.
 */
export async function pluginApiHeaders(
  service: string,
  url: string,
  headers: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  if (!isGuardedPluginApi(service) || new Headers(headers).has('authorization')) {
    return { ...headers };
  }
  const target = new URL(url);
  const protocol = target.protocol.slice(0, -1);
  const endpoint = optionalEnv(`services__${service}__${protocol}__0`);
  if (!endpoint || new URL(endpoint).origin !== target.origin) return { ...headers };
  if (
    protocol !== 'https' && !(protocol === 'http' &&
      (target.hostname === 'localhost' || target.hostname === '127.0.0.1' ||
        target.hostname === '[::1]'))
  ) {
    throw new Error(`Use HTTPS or loopback for the ${service} API credential.`);
  }
  const path = optionalEnv(INSTALLATION_SECRET_FILE_ENV);
  if (!path) throw new Error('The backend requires an installation secret file.');
  return { ...headers, authorization: `Bearer ${await bearerFor(service, path)}` };
}
