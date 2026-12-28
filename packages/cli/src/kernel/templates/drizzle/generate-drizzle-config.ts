/**
 * @module templates/drizzle/generate-drizzle-config
 *
 * Tier 1 generator for multi-engine Drizzle Kit L3 `drizzle.config.ts`.
 *
 * Normalizes `ConnectionStrings__<target>`, `<TARGET>_URI`, and `DATABASE_URL`
 * through `@netscript/database/connection-strings/<engine>` so Drizzle Kit and
 * NetScript runtime share one connection-string authority.
 */

import type { DbEngine } from '../../domain/db-engine.ts';

/** Options for generating `database/<engine>/drizzle.config.ts`. */
export interface DrizzleConfigOptions {
  /** Config key under `NetScript.Databases` (defaults to `'main'`). */
  readonly configKey: string;
  /** Database engine (defaults to `'postgres'`). */
  readonly engine?: DbEngine;
}

/** Convert a database config key into its uppercase `<TARGET>_URI` env var name. */
export function drizzleTargetEnvKey(configKey: string): string {
  const normalized = configKey.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
  return `${normalized || 'MAIN'}_URI`;
}

/** Generate `database/<engine>/drizzle.config.ts`. */
export function generateDrizzleConfig(options: DrizzleConfigOptions): string {
  const target = options.configKey;
  const engine = options.engine ?? 'postgres';
  const envKey = drizzleTargetEnvKey(target);
  const defaultExport = 'export' + ' default';

  switch (engine) {
    case 'postgres':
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
    case 'mysql':
      return `import { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';

const TARGET = ${JSON.stringify(target)};

function resolveDatabaseUrl(): string {
  const raw = (
    Deno.env.get(\`ConnectionStrings__\${TARGET}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL') ??
    'mysql://root:root@127.0.0.1:3306/app'
  ).trim();
  if (/^mysql:\\/\\//i.test(raw)) return raw;
  const s = normalizeMysqlConnectionString(raw);
  return \`mysql://\${encodeURIComponent(s.user)}:\${encodeURIComponent(s.password)}@\${s.host}:\${s.port}/\${encodeURIComponent(s.database)}\`;
}

${defaultExport} {
  dialect: 'mysql',
  schema: './spaces/*/schema.ts',
  out: './.netscript/drizzle',
  strict: true,
  verbose: false,
  dbCredentials: {
    url: resolveDatabaseUrl(),
  },
} as const;
`;
    case 'mssql':
      return `const TARGET = ${JSON.stringify(target)};

function resolveDatabaseUrl(): string {
  return (
    Deno.env.get(\`ConnectionStrings__\${TARGET}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL') ??
    'Server=127.0.0.1,1433;Database=master;User Id=sa;Password=NetscriptDev!2026;Encrypt=true;TrustServerCertificate=true'
  ).trim();
}

${defaultExport} {
  dialect: 'mssql',
  schema: './spaces/*/schema.ts',
  out: './.netscript/drizzle',
  strict: true,
  verbose: false,
  dbCredentials: {
    url: resolveDatabaseUrl(),
  },
} as const;
`;
    case 'sqlite':
      return `const TARGET = ${JSON.stringify(target)};

function resolveDatabaseUrl(): string {
  return (
    Deno.env.get(\`ConnectionStrings__\${TARGET}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL') ??
    'file:./app.db'
  ).trim();
}

${defaultExport} {
  dialect: 'sqlite',
  schema: './spaces/*/schema.ts',
  out: './.netscript/drizzle',
  strict: true,
  verbose: false,
  dbCredentials: {
    url: resolveDatabaseUrl(),
  },
} as const;
`;
    case 'turso':
      return `const TARGET = ${JSON.stringify(target)};

function resolveDatabaseUrl(): string {
  return (
    Deno.env.get(\`ConnectionStrings__\${TARGET}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL') ??
    'file:./app.db'
  ).trim();
}

${defaultExport} {
  dialect: 'turso',
  schema: './spaces/*/schema.ts',
  out: './.netscript/drizzle',
  strict: true,
  verbose: false,
  dbCredentials: {
    url: resolveDatabaseUrl(),
    ...(Deno.env.get('TURSO_AUTH_TOKEN') ? { authToken: Deno.env.get('TURSO_AUTH_TOKEN') } : {}),
  },
} as const;
`;
  }
}
