/**
 * Registry-backed import resolver for public scaffold output.
 */

import { SCAFFOLD_PACKAGES } from '../../kernel/constants/scaffold/scaffold-packages.ts';
import { JSR_SPECIFIERS } from '../../kernel/constants/jsr-specifiers.ts';
import type { JsrResolverPort } from '../../kernel/ports/jsr-resolver-port.ts';

const REGISTRY_SPECIFIERS: Readonly<Record<string, string>> = {
  [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_IN_PROCESS]: `${JSR_SPECIFIERS.sdk}/in-process`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_DISCOVERY]: `${JSR_SPECIFIERS.sdk}/discovery`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_STREAMS_CORE]: JSR_SPECIFIERS.streams,
  [SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS_CONTRACTS]: `${JSR_SPECIFIERS.workers}/contracts/v1`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_CONFIG]: JSR_SPECIFIERS.config,
  [SCAFFOLD_PACKAGES.NETSCRIPT_SERVICE]: JSR_SPECIFIERS.service,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN]: JSR_SPECIFIERS.plugin,
  [SCAFFOLD_PACKAGES.NETSCRIPT_CONTRACTS]: JSR_SPECIFIERS.contracts,
  [SCAFFOLD_PACKAGES.NETSCRIPT_SDK]: JSR_SPECIFIERS.sdk,
  [SCAFFOLD_PACKAGES.NETSCRIPT_MCP]: JSR_SPECIFIERS.mcp,
  [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_CLIENT]: `${JSR_SPECIFIERS.sdk}/client`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY]: `${JSR_SPECIFIERS.sdk}/query`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY_CLIENT]: `${JSR_SPECIFIERS.sdk}/query-client`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_LOGGER]: JSR_SPECIFIERS.logger,
  [SCAFFOLD_PACKAGES.NETSCRIPT_LOGGER_MIDDLEWARE]: `${JSR_SPECIFIERS.logger}/middleware`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_LOGGER_ORPC]: `${JSR_SPECIFIERS.logger}/orpc`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_TELEMETRY]: JSR_SPECIFIERS.telemetry,
  [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE]: JSR_SPECIFIERS.database,
  [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_SCRIPTS]: `${JSR_SPECIFIERS.database}/scripts`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_TRACING]: `${JSR_SPECIFIERS.database}/tracing`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE]: JSR_SPECIFIERS['plugin-auth-core'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE_CONFIG]: `${
    JSR_SPECIFIERS['plugin-auth-core']
  }/config`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE_CONTRACTS_V1]: `${
    JSR_SPECIFIERS['plugin-auth-core']
  }/contracts/v1`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE_DOMAIN]: `${
    JSR_SPECIFIERS['plugin-auth-core']
  }/domain`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE_PORTS]: `${
    JSR_SPECIFIERS['plugin-auth-core']
  }/ports`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE_STREAMS]: `${
    JSR_SPECIFIERS['plugin-auth-core']
  }/streams`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_AUTH_CORE_TESTING]: `${
    JSR_SPECIFIERS['plugin-auth-core']
  }/testing`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_AUTH_WORKOS]: JSR_SPECIFIERS['auth-workos'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_AUTH_BETTER_AUTH]: JSR_SPECIFIERS['auth-better-auth'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_AUTH_KV_OAUTH]: JSR_SPECIFIERS['auth-kv-oauth'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS]: JSR_SPECIFIERS.workers,
  [SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS_RUNTIME]: `${JSR_SPECIFIERS.workers}/runtime`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS_SCHEMAS]: `${JSR_SPECIFIERS.workers}/schemas`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_SAGAS_CORE]: JSR_SPECIFIERS['plugin-sagas-core'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_SAGAS_CORE_DOMAIN]: `${
    JSR_SPECIFIERS['plugin-sagas-core']
  }/domain`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE]: JSR_SPECIFIERS['plugin-triggers-core'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_ADAPTERS]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/adapters`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_BUILDERS]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/builders`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_CONFIG]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/config`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_CONTRACTS_V1]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/contracts/v1`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_DOMAIN]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/domain`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_PORTS]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/ports`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PLUGIN_TRIGGERS_CORE_RUNTIME]: `${
    JSR_SPECIFIERS['plugin-triggers-core']
  }/runtime`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_PRISMA_ADAPTER_MYSQL]: JSR_SPECIFIERS['prisma-adapter-mysql'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_ASPIRE]: JSR_SPECIFIERS.aspire,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH]: JSR_SPECIFIERS.fresh,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME]: JSR_SPECIFIERS['fresh-runtime'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_RUNTIME]: `${JSR_SPECIFIERS['fresh-runtime']}/runtime`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_VITE]: `${JSR_SPECIFIERS['fresh-runtime']}/vite`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_DEFER_ISLAND]: `${JSR_SPECIFIERS.fresh}/defer/island`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_BUILDERS]: `${JSR_SPECIFIERS.fresh}/builders`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_QUERY]: `${JSR_SPECIFIERS.fresh}/query`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_ROUTE]: `${JSR_SPECIFIERS.fresh}/route`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_SERVER]: `${JSR_SPECIFIERS.fresh}/server`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_VITE]: `${JSR_SPECIFIERS.fresh}/vite`,
  [SCAFFOLD_PACKAGES.NETSCRIPT_KV]: JSR_SPECIFIERS.kv,
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI]: JSR_SPECIFIERS['fresh-ui'],
  [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI_INTERACTIVE]: `${JSR_SPECIFIERS['fresh-ui']}/interactive`,
  [SCAFFOLD_PACKAGES.STD_PATH]: 'jsr:@std/path@^1.0.0',
  [SCAFFOLD_PACKAGES.STD_FS]: 'jsr:@std/fs@^1.0.0',
  [SCAFFOLD_PACKAGES.STD_ASSERT]: 'jsr:@std/assert@^1.0.0',
  [SCAFFOLD_PACKAGES.ZOD]: 'npm:zod@^4.6.7',
};

/** Scaffold import resolver that always returns registry specifiers. */
export class JsrImportResolver implements JsrResolverPort {
  /** Resolve a single import-map key. */
  resolveImport(specifier: string): string {
    const resolved = REGISTRY_SPECIFIERS[specifier];
    if (resolved === undefined) {
      throw new Error(`No JSR import mapping registered for "${specifier}".`);
    }
    return resolved;
  }

  /** Resolve a set of import-map keys. */
  resolveImports(specifiers: readonly string[]): Record<string, string> {
    const imports: Record<string, string> = {};
    for (const specifier of specifiers) {
      imports[specifier] = this.resolveImport(specifier);
    }
    return imports;
  }
}
