import { cacheQuery, setCacheProvider } from '@netscript/sdk/cache';

/**
 * Install the default KV-backed SDK cache provider for Fresh server bootstraps.
 *
 * Kept in a dedicated leaf module so Vite builds configured with
 * `unifiedRuntime.serverCache: false` can replace it with a zero-import no-op
 * and prune `@netscript/kv` (`_ssr/kv.mjs`) from production SSR bundles.
 */
export function installDefaultServerCache(): boolean {
  setCacheProvider(cacheQuery);
  return true;
}
