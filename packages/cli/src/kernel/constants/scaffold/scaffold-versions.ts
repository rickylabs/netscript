/**
 * Version constants for scaffold dependencies.
 */
export const SCAFFOLD_VERSIONS = {
  ASPIRE_SDK: '17.0.2',
  DOTNET_SDK: '10.0.0',
  NETSCRIPT_NUGET: '1.0.0',
  OTEL_COLLECTOR: '0.115.0',
  MICROSOFT_EXTENSIONS: '10.0.0',
  OTEL_INSTRUMENTATION: '1.14.0',
  SWASHBUCKLE: '10.0.1',
  /** garnet-server dotnet tool pin for the Docker-less Garnet executable arm. */
  GARNET_TOOL: '2.2.14',
  /**
   * Pure-TypeScript Drizzle ORM pin the TypeScript AppHost loads for the `<name>_auth`
   * PostgreSQL credential readiness check (`drizzle-orm/postgres/client`).
   */
  APPHOST_DRIZZLE_ORM: '1.0.0-rc.6',
} as const;
