/** Three ways to sign in, and the principal that each of them gives. */
import type { DocumentedChoice } from '../parts.tsx';

/** A provider with a preset, and how its settings are written. */
export interface Provider {
  readonly name: string;
  /** Its function in `providers`. */
  readonly preset: string;
  /** Start of the names of its variables. */
  readonly prefix: string;
  /** One more setting that it needs. */
  readonly setting?: string;
}

export const PROVIDERS: readonly Provider[] = [
  { name: 'Google', preset: 'google', prefix: 'GOOGLE' },
  { name: 'GitHub', preset: 'github', prefix: 'GITHUB' },
  { name: 'GitLab', preset: 'gitlab', prefix: 'GITLAB' },
  { name: 'Microsoft Entra ID', preset: 'azureAd', prefix: 'ENTRA', setting: 'tenantId' },
  { name: 'Okta', preset: 'okta', prefix: 'OKTA', setting: 'domain' },
  { name: 'Auth0', preset: 'auth0', prefix: 'AUTH0', setting: 'domain' },
  { name: 'AWS Cognito', preset: 'awsCognito', prefix: 'COGNITO', setting: 'issuer' },
  { name: 'Clerk', preset: 'clerk', prefix: 'CLERK', setting: 'domain' },
  { name: 'Logto', preset: 'logto', prefix: 'LOGTO', setting: 'domain' },
  { name: 'Slack', preset: 'slack', prefix: 'SLACK' },
  { name: 'Discord', preset: 'discord', prefix: 'DISCORD' },
  { name: 'Facebook', preset: 'facebook', prefix: 'FACEBOOK' },
  { name: 'X', preset: 'twitter', prefix: 'X' },
  { name: 'Spotify', preset: 'spotify', prefix: 'SPOTIFY' },
];

/** Name of the variable for a setting, such as `ENTRA_TENANT_ID` for `tenantId`. */
export function variableOf({ prefix }: Provider, setting: string): string {
  return `${prefix}_${setting.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`;
}

/** The sample with the first provider, written for another one. The build checks each of them. */
export function sampleFor(provider: Provider, sample: string): string {
  const [first] = PROVIDERS;
  const { preset, prefix, setting } = provider;
  const written = sample.replace(`providers.${first.preset}(`, `providers.${preset}(`)
    .replaceAll(`'${first.prefix}_`, `'${prefix}_`);
  if (!setting) return written;
  return written.replace(
    /( +)redirectUri: .*\n/,
    `$&$1${setting}: getRequiredEnv('${variableOf(provider, setting)}'),\n`,
  );
}

export interface SignInKind extends DocumentedChoice {
  readonly sample: string;
  /** What it does for you, below the code. */
  readonly note: string;
  /** OAuth has the list of its providers here. */
  readonly parts?: readonly (readonly [name: string, text: string])[];
}

export const SIGN_IN_KINDS: readonly SignInKind[] = [
  {
    value: 'oauth',
    label: 'OAuth',
    text: `OAuth and OpenID Connect, with ${PROVIDERS.length} provider presets.`,
    link: 'provider presets',
    page: '/identity-access/auth/#provider-presets-and-custom-providers',
    sample: 'auth-oauth.ts',
    note: 'PKCE runs on every sign-in, and tokens are encrypted before they are stored.',
  },
  {
    value: 'better-auth',
    label: 'Better Auth',
    text: 'Your own instance and its plugins.',
    link: 'plugins',
    page: '/identity-access/better-auth-plugins/',
    sample: 'auth-better.ts',
    note: 'Your accounts stay in your own database.',
    parts: [
      ['Email code', 'Six digits, valid for 5 minutes.'],
      ['Magic link', 'Valid for 5 minutes. Only its hash is stored.'],
      ['Phone code', 'Sent by SMS, only to the countries you allow.'],
      ['Your plugins', 'Any plugin of Better Auth, in the same instance.'],
    ],
  },
  {
    value: 'workos',
    label: 'WorkOS',
    text: 'AuthKit, with single sign-on for the companies you sell to.',
    link: 'AuthKit',
    page: '/identity-access/auth/#the-three-backends',
    sample: 'auth-workos.ts',
    note: 'Sign a person out, and all of their sessions end.',
    parts: [
      ['AuthKit', 'The hosted sign-in page.'],
      ['Single sign-on', 'SAML and OpenID Connect for each company.'],
      ['Sealed sessions', 'Encrypted in the cookie, with a password that only you have.'],
      ['Session refresh', 'The session is renewed on every request.'],
    ],
  },
];

/** The fields of a principal. */
export const PRINCIPAL = [
  ['Subject', 'Who is calling: a person, a service or a key.'],
  ['Roles', 'Services compare them with the rule in the contract.'],
  ['Scopes', 'They limit an agent or a key to a few operations.'],
  ['Claims', 'Streams send only the rows of this tenant.'],
] as const;

export interface Caller {
  readonly label: string;
  /** One value for each field. A field can be empty. */
  readonly values: readonly string[];
}

export const CALLERS: readonly Caller[] = [
  { label: 'A person', values: ['user_4f21', 'admin', 'members:write', 'tenant acme'] },
  { label: 'An API key', values: ['nightly-export', '', 'members:read', 'tenant acme'] },
];
