/**
 * Catalog-backed dependency pins for scaffolded Fresh apps.
 *
 * NPM versions mirror the root `deno.json` catalog so scaffold output follows
 * workspace dependency bumps.
 */
export const SCAFFOLD_APP_CATALOG = {
  DRIZZLE_ORM: '1.0.0-rc.6',
  MYSQL2: '^3.27.0',
  MSSQL: '^12.8.9',
  TURSO_DATABASE: '0.8.4',
  TURSO_SYNC: '0.8.4',
  TURSO_SERVERLESS: '1.4.1',
  ORPC_CLIENT: '2.0.0-beta.55',
  ORPC_CONTRACT: '2.0.0-beta.55',
  ORPC_OPENAPI: '2.0.0-beta.55',
  ORPC_SERVER: '2.0.0-beta.55',
  ORPC_SHARED: '2.0.0-beta.55',
  ORPC_TANSTACK_QUERY: '2.0.0-beta.55',
  ORPC_ZOD: '2.0.0-beta.55',
  PREACT: '^11.3.0',
  PREACT_RENDER_TO_STRING: '^6.8.4',
  PREACT_SIGNALS: '2.12.0',
  TANSTACK_DB: '0.15.2',
  TANSTACK_PREACT_QUERY: '^5.108.9',
  TANSTACK_QUERY_CORE: '^5.108.9',
  TANSTACK_QUERY_DB_COLLECTION: '1.4.8',
  TANSTACK_REACT_DB: '0.5.12',
  TAILWINDCSS: '^4.3.5',
  TAILWINDCSS_VITE: '^4.3.5',
  VITE: '8.4.4',
  ZOD: '^4.6.7',
} as const;

/** Catalog entries owned by the root of every generated standalone workspace. */
export const SCAFFOLD_WORKSPACE_CATALOG = {
  zod: SCAFFOLD_APP_CATALOG.ZOD,
} as const;

export const SCAFFOLD_APP_IMPORTS = {
  '@orpc/client': `npm:@orpc/client@${SCAFFOLD_APP_CATALOG.ORPC_CLIENT}`,
  '@orpc/contract': `npm:@orpc/contract@${SCAFFOLD_APP_CATALOG.ORPC_CONTRACT}`,
  '@orpc/openapi': `npm:@orpc/openapi@${SCAFFOLD_APP_CATALOG.ORPC_OPENAPI}`,
  '@orpc/server': `npm:@orpc/server@${SCAFFOLD_APP_CATALOG.ORPC_SERVER}`,
  '@orpc/shared': `npm:@orpc/shared@${SCAFFOLD_APP_CATALOG.ORPC_SHARED}`,
  '@orpc/tanstack-query': `npm:@orpc/tanstack-query@${SCAFFOLD_APP_CATALOG.ORPC_TANSTACK_QUERY}`,
  '@orpc/zod': `npm:@orpc/zod@${SCAFFOLD_APP_CATALOG.ORPC_ZOD}`,
  'preact': `npm:preact@${SCAFFOLD_APP_CATALOG.PREACT}`,
  '@preact/signals': `npm:@preact/signals@${SCAFFOLD_APP_CATALOG.PREACT_SIGNALS}`,
  '@tanstack/db': `npm:@tanstack/db@${SCAFFOLD_APP_CATALOG.TANSTACK_DB}`,
  '@tanstack/preact-query':
    `npm:@tanstack/preact-query@${SCAFFOLD_APP_CATALOG.TANSTACK_PREACT_QUERY}`,
  '@tanstack/query-core': `npm:@tanstack/query-core@${SCAFFOLD_APP_CATALOG.TANSTACK_QUERY_CORE}`,
  '@tanstack/query-db-collection':
    `npm:@tanstack/query-db-collection@${SCAFFOLD_APP_CATALOG.TANSTACK_QUERY_DB_COLLECTION}`,
  '@tanstack/react-db': `npm:@tanstack/react-db@${SCAFFOLD_APP_CATALOG.TANSTACK_REACT_DB}`,
  '@tailwindcss/vite': `npm:@tailwindcss/vite@${SCAFFOLD_APP_CATALOG.TAILWINDCSS_VITE}`,
  'tailwindcss': `npm:tailwindcss@${SCAFFOLD_APP_CATALOG.TAILWINDCSS}`,
  'vite': `npm:vite@${SCAFFOLD_APP_CATALOG.VITE}`,
  'zod': `npm:zod@${SCAFFOLD_WORKSPACE_CATALOG.zod}`,
} as const;
