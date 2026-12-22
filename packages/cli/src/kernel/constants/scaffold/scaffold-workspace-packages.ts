export const SCAFFOLD_WORKSPACE_PACKAGES = [
  'ai',
  'aspire',
  'charts',
  'cli',
  'config',
  'cron',
  'database',
  'database-drizzle',
  'database-drizzle-postgres',
  'database-drizzle-mysql',
  'database-drizzle-mssql',
  'database-drizzle-turso',
  'database-drizzle-sqlite',
  'email',
  'fresh',
  'fresh-runtime',
  'fresh-ui',
  // `@netscript/fresh-ui` imports its theme bytes from this package, so local-source scaffolds copy
  // it and JSR scaffolds exempt it from the minimum-age window with the rest of the release train.
  'fresh-ui-themes',
  'kv',
  'logger',
  'mcp',
  'plugin',
  'plugin-ai-core',
  'plugin-auth-core',
  'auth-workos',
  'auth-better-auth',
  'auth-kv-oauth',
  'plugin-notifications-core',
  'push-webpush',
  'push-fcm',
  'plugin-sagas-core',
  // `@netscript/cli` imports the frontend contribution contracts, which import the devtools core,
  // so local-source scaffolds copy both instead of resolving them from JSR.
  'plugin-frontend-core',
  'devtools-core',
  'queue',
  'runtime-config',
  'sdk',
  'service',
  'sms',
  'contracts',
  'plugin-workers-core',
  'plugin-streams-core',
  'plugin-triggers-core',
  'telemetry',
  'watchers',
] as const;

export const SCAFFOLD_ENGINE_WORKSPACE_PACKAGES: Readonly<Record<string, readonly string[]>> = {
  mysql: ['prisma-adapter-mysql'],
} as const;

/** Published plugin connectors that generated projects may install after scaffolding. */
export const SCAFFOLD_CONNECTOR_PACKAGES = [
  'plugin-ai',
  'plugin-auth',
  'plugin-notifications',
  'plugin-sagas',
  'plugin-streams',
  'plugin-triggers',
  'plugin-workers',
] as const;

/** Complete NetScript release-train inventory used by generated JSR workspaces. */
export const SCAFFOLD_JSR_RELEASE_PACKAGES: readonly string[] = [
  ...SCAFFOLD_WORKSPACE_PACKAGES,
  ...Object.values(SCAFFOLD_ENGINE_WORKSPACE_PACKAGES).flat(),
  ...SCAFFOLD_CONNECTOR_PACKAGES,
];

export type ScaffoldLocalPackage = (typeof SCAFFOLD_WORKSPACE_PACKAGES)[number];
