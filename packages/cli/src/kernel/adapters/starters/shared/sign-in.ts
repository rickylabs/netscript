import { TEMPLATE_KEYS, type TemplateKey } from '../../../assets/manifest.ts';
import { netscriptJsrSpecifier } from '../../../constants/jsr-specifiers.ts';
import { replaceOnce } from '../edit-source.ts';

/** Packages that the sign-in needs next to the ordinary imports of a project. */
const PACKAGES = [
  ['service', '/auth'],
  ['service', '/rate-limit'],
  ['auth-better-auth', ''],
  ['auth-better-auth', '/passwordless'],
  ['email', ''],
  ['email', '/smtp'],
  ['plugin-auth-core', '/sdk'],
] as const;

/**
 * Files of the sign-in with a code by email.
 *
 * The starter brings the contract with its `account` procedures, `lib/account.ts`, a typed client in
 * `lib/<service>.ts`, and the route `/inbox` of the service.
 */
export function signInFiles(
  app: string,
  service: string,
  engine: string,
): readonly (readonly [string, TemplateKey])[] {
  return [
    [`services/${service}/src/application/sign-in.ts`, TEMPLATE_KEYS.starterSignInPort],
    [`services/${service}/src/adapters/sign-in.ts`, TEMPLATE_KEYS.starterSignIn],
    [
      `services/${service}/src/adapters/drizzle-db.ts`,
      engine === 'postgres'
        ? TEMPLATE_KEYS.starterDrizzleDbPostgres
        : TEMPLATE_KEYS.starterDrizzleDbSqlite,
    ],
    [`services/${service}/src/adapters/mail.ts`, TEMPLATE_KEYS.starterMail],
    [`apps/${app}/lib/calls.ts`, TEMPLATE_KEYS.starterCalls],
    [`apps/${app}/lib/format.ts`, TEMPLATE_KEYS.starterFormat],
    [`apps/${app}/lib/session.ts`, TEMPLATE_KEYS.starterSession],
    [`apps/${app}/lib/sign-in.ts`, TEMPLATE_KEYS.starterSignInForms],
    [`apps/${app}/routes/(_components)/text-field.tsx`, TEMPLATE_KEYS.starterTextField],
    [`apps/${app}/routes/(_components)/sign-in-frame.tsx`, TEMPLATE_KEYS.starterSignInFrame],
    [`apps/${app}/routes/(_components)/signed-in.tsx`, TEMPLATE_KEYS.starterSignedIn],
    [`apps/${app}/routes/sign-in.tsx`, TEMPLATE_KEYS.starterSignInPage],
    [`apps/${app}/routes/sign-out.ts`, TEMPLATE_KEYS.starterSignOutRoute],
    [`apps/${app}/routes/inbox.tsx`, TEMPLATE_KEYS.starterInboxPage],
    [`apps/${app}/routes/health.tsx`, TEMPLATE_KEYS.starterHealthPage],
    [`apps/${app}/assets/sign-in.css`, TEMPLATE_KEYS.starterSignInCss],
  ];
}

/** Imports that the sign-in adds to the configuration of a project. */
export const signInImports = (): Record<string, string> => ({
  '@std/http/cookie': 'jsr:@std/http@^1/cookie',
  ...Object.fromEntries(
    PACKAGES.map(([name, subpath]) => [
      `@netscript/${name}${subpath}`,
      netscriptJsrSpecifier(name, subpath),
    ]),
  ),
});

/** The local inbox shows sign-in codes, so only this computer can open the development server. */
export function localServer(source: string): string {
  const build = "'import.meta.env.NETSCRIPT_BUILD': JSON.stringify(command === 'build')";
  const changes: [string, string][] = [
    [
      "  const env = loadEnv(mode, appRoot, '');\n",
      "  const env = loadEnv(mode, appRoot, '');\n" +
      '  // The local inbox shows sign-in codes. With a host that others can reach, it stays closed.\n' +
      "  const host = env.NETSCRIPT_VITE_HOST ?? '127.0.0.1';\n",
    ],
    ["      host: env.NETSCRIPT_VITE_HOST ?? '0.0.0.0',\n", '      host,\n'],
    [
      `    define: { ${build} },\n`,
      `    define: {\n      ${build},\n` +
      "      'import.meta.env.NETSCRIPT_VITE_HOST': JSON.stringify(host),\n    },\n",
    ],
  ];
  return changes.reduce((text, [from, to]) => replaceOnce(text, from, to), source);
}
