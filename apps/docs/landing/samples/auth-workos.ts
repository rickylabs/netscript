// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { createWorkosBackend } from '@netscript/auth-workos';
import type { AuthenticatorPort } from '@netscript/service/auth';

declare const workos: Parameters<typeof createWorkosBackend>[0]['workos'];
declare function getRequiredEnv(name: string): string;

// #region sample
export const authenticator = createWorkosBackend({
  workos,
  cookiePassword: getRequiredEnv('WORKOS_COOKIE_PASSWORD'),
  refresh: 'always',
});
// #endregion

authenticator satisfies AuthenticatorPort;
