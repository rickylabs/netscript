import { env } from 'node:process';

/** Apply the same production policy to the console sink and RPC diagnostics. */
export function isProduction(): boolean {
  return env.DENO_ENV === 'production' ||
    env.NODE_ENV === 'production' ||
    Boolean(env.DENO_DEPLOYMENT_ID);
}
