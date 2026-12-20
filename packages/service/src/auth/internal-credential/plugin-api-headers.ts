import { deriveInternalCredential } from './internal-credential.ts';
import { loadInstallationSecret } from './installation-secret.ts';

/** Whether this backend's AppHost has registered the service as a guarded plugin API. */
export function isGuardedPluginApi(service: string): boolean {
  if (typeof Deno === 'undefined' || !Deno.env || !service) return false;
  try {
    return Deno.env.get('NETSCRIPT_PLUGIN_API_AUTH')?.split(',').includes(service) === true;
  } catch (error) {
    // Restricted clients without the AppHost environment remain ordinary anonymous clients.
    if (error instanceof Deno.errors.NotCapable) return false;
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
  const endpoint = Deno.env.get(`services__${service}__${protocol}__0`);
  if (!endpoint || new URL(endpoint).origin !== target.origin) return { ...headers };
  if (
    protocol !== 'https' && !(protocol === 'http' &&
      (target.hostname === 'localhost' || target.hostname === '127.0.0.1' ||
        target.hostname === '[::1]'))
  ) {
    throw new Error(`Use HTTPS or loopback for the ${service} API credential.`);
  }
  const secret = await loadInstallationSecret();
  return { ...headers, authorization: `Bearer ${await deriveInternalCredential(secret, service)}` };
}
