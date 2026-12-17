/** Apply the same production policy to the console sink and RPC diagnostics. */
export function isProduction(): boolean {
  return Deno.env.get('DENO_ENV') === 'production' ||
    Deno.env.get('NODE_ENV') === 'production' ||
    Boolean(Deno.env.get('DENO_DEPLOYMENT_ID'));
}
