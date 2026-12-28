// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { createKvOAuthBackend, getRequiredEnv, providers } from '@netscript/auth-kv-oauth';
import type { AuthenticatorPort } from '@netscript/service/auth';

// #region sample
export const authenticator = await createKvOAuthBackend({
  provider: providers.google({ //@pick
    clientId: getRequiredEnv('GOOGLE_CLIENT_ID'),
    clientSecret: getRequiredEnv('GOOGLE_CLIENT_SECRET'),
    redirectUri: 'https://acme.example/auth/callback',
  }),
});
// #endregion

authenticator satisfies AuthenticatorPort;
