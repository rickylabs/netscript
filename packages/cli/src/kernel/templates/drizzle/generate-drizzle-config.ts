/**
 * @module templates/drizzle/generate-drizzle-config
 *
 * Tier 1 generator for a PostgreSQL 18 Drizzle Kit L3 `drizzle.config.ts`.
 *
 * Normalizes `ConnectionStrings__<target>`, `<TARGET>_URI`, and `DATABASE_URL`
 * through `@netscript/database/connection-strings/postgres` so Drizzle Kit and
 * NetScript runtime share one connection-string authority.
 */

/** Options for generating `database/postgres/drizzle.config.ts`. */
export interface DrizzleConfigOptions {
  /** Config key under `NetScript.Databases` (defaults to `'main'`). */
  readonly configKey: string;
}

/** Convert a database config key into its uppercase `<TARGET>_URI` env var name. */
export function drizzleTargetEnvKey(configKey: string): string {
  const normalized = configKey.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
  return `${normalized || 'MAIN'}_URI`;
}

/** Generate `database/postgres/drizzle.config.ts`. */
export function generateDrizzleConfig(options: DrizzleConfigOptions): string {
  const target = options.configKey;
  const envKey = drizzleTargetEnvKey(target);
  const defaultExport = 'export' + ' default';
  return `import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';

const TARGET = ${JSON.stringify(target)};

function resolveDatabaseUrl(): string {
  const raw =
    Deno.env.get(\`ConnectionStrings__\${TARGET}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL') ??
    'postgresql://postgres:postgres@127.0.0.1:5432/postgres';
  return normalizePostgresConnectionString(raw);
}

${defaultExport} {
  dialect: 'postgresql',
  schema: './spaces/*/schema.ts',
  out: './.netscript/drizzle',
  strict: true,
  verbose: false,
  dbCredentials: {
    url: resolveDatabaseUrl(),
  },
} as const;
`;
}
