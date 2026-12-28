// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { createBetterAuthBackend } from '@netscript/auth-better-auth';
import type { AuthenticatorPort } from '@netscript/service/auth';

declare const auth: Parameters<typeof createBetterAuthBackend>[0]['auth'];
declare function getRequiredEnv(name: string): string;

// #region sample
export const authenticator = createBetterAuthBackend({
  auth,
  sessionTokenSecret: getRequiredEnv('BETTER_AUTH_SECRET'),
});
// #endregion

authenticator satisfies AuthenticatorPort;
