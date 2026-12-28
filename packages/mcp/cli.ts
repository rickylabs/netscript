/**
 * Executable stdio entrypoint for the NetScript MCP server.
 * @module
 */
import { createMcpServer } from './src/application/runner/mcp-server.ts';
import { AspireTelemetrySnapshot } from './src/infrastructure/telemetry/aspire-telemetry-snapshot.ts';
import type { McpServer } from './src/application/runner/mcp-server.ts';
import { createDocsFlows } from './src/application/docs/docs-flows.ts';
import { FetchTelemetryProbe } from './src/infrastructure/fetch-telemetry-probe.ts';
import {
  createAspireDashboardFetch,
  createResolvedTelemetryQuery,
  readTelemetryEndpointEnvironment,
} from './src/infrastructure/telemetry/telemetry-query-adapter.ts';
import { runNewlineStdio } from './src/infrastructure/stdio-transport.ts';
import {
  FilesystemDocsCorpus,
  isIndexableDocsRoot,
} from './src/infrastructure/filesystem-docs-corpus.ts';
import { ReleaseEmbeddedDocsCorpus } from './src/infrastructure/release-embedded-docs-corpus.ts';
import { resolve } from '@std/path';
import { createGetAppStatusFlow } from './src/application/flows/get-app-status-flow.ts';
import { createGetRecentErrorsFlow } from './src/application/flows/get-recent-errors-flow.ts';
import { createGetRunFlow } from './src/application/flows/get-run-flow.ts';
import { createListRunsFlow } from './src/application/flows/list-runs-flow.ts';
import { createGetLastJobResultFlow } from './src/application/flows/get-last-job-result-flow.ts';
import { createAnalyzeServicePerformanceFlow } from './src/application/flows/analyze-service-performance-flow.ts';
import { createAnalyzeDbBottlenecksFlow } from './src/application/flows/analyze-db-bottlenecks-flow.ts';
import { AspireDoctorFamily } from './src/infrastructure/aspire-doctor-family.ts';
import {
  PluginDoctorFamily,
  UnwiredProjectDoctor,
} from './src/infrastructure/plugin-doctor-family.ts';
import { ProjectWiringDoctorFamily } from './src/infrastructure/project-wiring-doctor-family.ts';
import { createDoctorFlow } from './src/application/flows/doctor-flow.ts';
import type { CommandCatalogPort } from './src/domain/command-catalog-port.ts';
import type { CommandExecutorPort } from './src/domain/command-executor-port.ts';
import type { ProjectDoctorPort } from './src/domain/project-doctor-port.ts';
import { type CommandPolicy, DEFAULT_COMMAND_POLICY } from './src/domain/command-policy.ts';
import { createListCommandsFlow } from './src/application/flows/list-commands-flow.ts';
import { createExecuteCommandFlow } from './src/application/flows/execute-command-flow.ts';
import { StaticCommandCatalog } from './src/infrastructure/static-command-catalog.ts';
import { SpawnCommandExecutor } from './src/infrastructure/spawn-command-executor.ts';
import type { EmbeddedDocsSource } from './src/infrastructure/embedded-docs-corpus.ts';
import { FilesystemDiagnosticEvidence } from './src/infrastructure/filesystem-diagnostic-evidence.ts';
import { createRecordDriftFlow } from './src/application/flows/record-drift-flow.ts';
import type { ToolFlow } from './src/domain/tool-types.ts';
import type { DiagnosticEvidencePort } from './src/domain/diagnostic-evidence-port.ts';
import { withFlowReceipt } from './src/application/runner/receipt-lifecycle.ts';
import { createListApiServicesFlow } from './src/application/flows/list-api-services-flow.ts';
import { createListServiceOperationsFlow } from './src/application/flows/list-service-operations-flow.ts';
import { createGetOperationSchemaFlow } from './src/application/flows/get-operation-schema-flow.ts';
import { createServiceEndpointDirectory } from './src/application/service-endpoint-directory.ts';
import type { ServiceEndpointDirectoryPort } from './src/ports/service-endpoint-directory-port.ts';
import type { ExportSurfaceCorpusPort } from './src/ports/export-surface-corpus-port.ts';
import { createExportSurfaceFlows } from './src/application/export-surfaces/export-surface-flows.ts';
import { EmbeddedExportSurfaceCorpus } from './src/infrastructure/export-surfaces/embedded-export-surface-corpus.ts';
import { AspirePsDashboardReader } from './src/infrastructure/aspire-ps-dashboard-reader.ts';
import type { AspirePsDashboardPort } from './src/domain/telemetry-endpoint.ts';

import { FreshUiRegistryCatalog } from './src/infrastructure/fresh-ui-registry-catalog.ts';
import { createUiRegistryFlows } from './src/application/registry/ui-registry-flows.ts';
import type { UiRegistryCatalogPort } from './src/ports/ui-registry-catalog-port.ts';
import {
  type CommandApprovalNonceStore,
  MemoryApprovalNonceStore,
} from './src/domain/db/command-approval.ts';
import type { DbControlPlanePort } from './src/ports/db-control-plane-port.ts';
import type { DbMetricsSnapshotPort } from './src/ports/db-metrics-snapshot-port.ts';
import { DbPolicyBoundary } from './src/application/db/db-policy-boundary.ts';
import { createDbFlows } from './src/application/db/db-flows.ts';
import { WorkspaceDbControlPlane } from './src/infrastructure/db/workspace-db-control-plane.ts';

export * from './mod.ts';

/** Optional CLI trigger collaborators and policy supplied by an outer composition. */
export interface McpCliOptions {
  /** Override UI registry reads, for example with the selected app's namespaced registries. */
  readonly uiRegistryCatalog?: UiRegistryCatalogPort;
  /** Override the running-AppHost dashboard reader for embedders and fixtures. */
  readonly aspirePs?: AspirePsDashboardPort;
  /** Dynamic command catalog, supplied by the NetScript CLI in S7. */ readonly commandCatalog?:
    CommandCatalogPort;
  /** Command execution adapter. */ readonly commandExecutor?: CommandExecutorPort;
  /** Override for the conservative command allowlist. */ readonly commandPolicy?: CommandPolicy;
  /** Real project diagnostics supplied by the NetScript CLI. */ readonly projectDoctor?:
    ProjectDoctorPort;
  /** Project root used by docs, execution, and doctor flows. */ readonly projectRoot?: string;
  /** Explicit public documentation corpus root. */ readonly docsRoot?: string;
  /** Explicit telemetry endpoint supplied by the outer CLI. */ readonly endpoint?: string;
  /** Additional package-embedded documentation supplied by an outer CLI. */ readonly embeddedDocs?:
    readonly EmbeddedDocsSource[];
  /** Override project-local diagnostic evidence persistence. */ readonly diagnosticEvidence?:
    DiagnosticEvidencePort;
  /** Report a non-fatal failure to persist diagnostic evidence. */ readonly onEvidenceWarning?: (
    message: string,
  ) => void;
  /** Override service discovery and probing for embedders and fixtures. */ readonly serviceEndpointDirectory?:
    ServiceEndpointDirectoryPort;
  /** Override the generated first-party export corpus for embedders and fixtures. */ readonly exportSurfaceCorpus?:
    ExportSurfaceCorpusPort;
  /** Out-of-band HMAC-SHA256 secret used to verify signed human approvals (`confirm` tier). */
  readonly approvalSecret?: string;
  /** Deployment environment bound into approval verification (defaults to `NETSCRIPT_ENV` or `'development'`). */
  readonly approvalEnvironment?: string;
  /** Optional principal allowlist; when non-empty, only listed principals may sign approvals. */
  readonly allowedPrincipals?: readonly string[];
  /** Optional shared single-use nonce store for replay protection. */
  readonly nonceStore?: CommandApprovalNonceStore;
  /** Optional override for the Drizzle database control plane. */
  readonly dbControlPlane?: DbControlPlanePort;
  /** Optional runtime database metrics snapshot source for `analyze_db_bottlenecks`. */
  readonly dbMetrics?: DbMetricsSnapshotPort;
}

/** Resolve public docs by explicit flag, environment, then an indexable project bundle. */
export function resolveDocsRoot(
  args: readonly string[] = Deno.args,
  environmentRoot: string | undefined = Deno.env.get('NETSCRIPT_DOCS_ROOT'),
  projectRoot: string = Deno.cwd(),
): string | undefined {
  const flagIndex = args.indexOf('--docs-root');
  const flagRoot = flagIndex >= 0 ? args[flagIndex + 1] : undefined;
  if (flagRoot) return resolve(projectRoot, flagRoot);
  if (environmentRoot) return resolve(projectRoot, environmentRoot);
  const projectDocsRoot = resolve(projectRoot, '.netscript', 'docs');
  return isIndexableDocsRoot(projectDocsRoot) ? projectDocsRoot : undefined;
}

/** Run the MCP server on Deno standard input and output. */
export async function runMcpStdioServer(
  options: McpCliOptions = {},
): Promise<void> {
  const projectRoot = options.projectRoot ?? Deno.cwd();
  const docsRoot = options.docsRoot ??
    resolveDocsRoot(Deno.args, Deno.env.get('NETSCRIPT_DOCS_ROOT'), projectRoot);
  const server = createMcpCliServer({
    ...options,
    ...(docsRoot ? { docsRoot } : {}),
  });
  await runNewlineStdio(server, Deno.stdin.readable, Deno.stdout.writable);
}

/** Compose the generic MCP server with optional outer CLI adapters. */
export function createMcpCliServer(options: McpCliOptions = {}): McpServer {
  const projectRoot = options.projectRoot ?? Deno.cwd();
  const aspirePs = options.aspirePs ?? new AspirePsDashboardReader({
    appHostPath: resolve(projectRoot, 'aspire', 'apphost.mts'),
  });
  const environment = {
    ...readTelemetryEndpointEnvironment(),
    ...(options.endpoint ? { NETSCRIPT_TELEMETRY_ENDPOINT: options.endpoint } : {}),
  };
  const query = createResolvedTelemetryQuery(undefined, environment, { aspirePs });
  const snapshot = new AspireTelemetrySnapshot({
    projectRoot,
    endpoint: options.endpoint ?? environment.NETSCRIPT_TELEMETRY_ENDPOINT,
    dashboardPort: environment.ASPIRE_DASHBOARD_PORT,
  });
  const configuredDocsRoot = options.docsRoot ??
    resolveDocsRoot([], Deno.env.get('NETSCRIPT_DOCS_ROOT'), projectRoot);
  const docsCorpus = configuredDocsRoot
    ? new FilesystemDocsCorpus({ root: configuredDocsRoot })
    : new ReleaseEmbeddedDocsCorpus({ additionalDocuments: options.embeddedDocs });
  const docsSelection = configuredDocsRoot
    ? { kind: 'filesystem' as const, root: configuredDocsRoot }
    : { kind: 'embedded' as const, root: null };
  const evidence = options.diagnosticEvidence ?? new FilesystemDiagnosticEvidence(projectRoot);
  const warnEvidence = options.onEvidenceWarning ?? ((message: string) => console.error(message));
  const probe = new FetchTelemetryProbe((endpoint) =>
    createAspireDashboardFetch(endpoint, {}) ?? fetch
  );
  const serviceDirectory = options.serviceEndpointDirectory ?? createServiceEndpointDirectory({
    projectRoot,
  });
  const exportSurfaceFlows = createExportSurfaceFlows(
    options.exportSurfaceCorpus ?? new EmbeddedExportSurfaceCorpus(),
  );
  const commandExecutor = options.commandExecutor ?? new SpawnCommandExecutor({ cwd: projectRoot });
  const dbControlPlane = options.dbControlPlane ?? new WorkspaceDbControlPlane({
    projectRoot,
    cliIdentity: commandExecutor.identity,
  });
  const approvalSecret = options.approvalSecret ?? Deno.env.get('NETSCRIPT_MCP_APPROVAL_SECRET');
  const approvalEnvironment = options.approvalEnvironment ??
    Deno.env.get('NETSCRIPT_ENV') ?? 'development';
  const envPrincipals = Deno.env.get('NETSCRIPT_MCP_ALLOWED_PRINCIPALS');
  const allowedPrincipals = options.allowedPrincipals ??
    (envPrincipals
      ? envPrincipals.split(',').map((entry) => entry.trim()).filter(Boolean)
      : undefined);
  const nonceStore = options.nonceStore ?? new MemoryApprovalNonceStore();
  const dbBoundary = new DbPolicyBoundary({
    policy: options.commandPolicy ?? DEFAULT_COMMAND_POLICY,
    approvalSecret,
    approvalEnvironment,
    allowedPrincipals,
    nonceStore,
    projectRoot,
    controlPlane: dbControlPlane,
  });
  const dbFlows = createDbFlows({
    controlPlane: dbControlPlane,
    boundary: dbBoundary,
  });
  return createMcpServer({
    probe,
    environment,
    aspirePs,
    flows: {
      ...createUiRegistryFlows(options.uiRegistryCatalog ?? new FreshUiRegistryCatalog()),
      ...createDocsFlows(docsCorpus, docsSelection),
      db_inspect_spaces: withReceipt(
        dbFlows.db_inspect_spaces,
        evidence,
        'mcp db_inspect_spaces',
        warnEvidence,
      ),
      db_plan: withReceipt(dbFlows.db_plan, evidence, 'mcp db_plan', warnEvidence),
      db_check: withReceipt(dbFlows.db_check, evidence, 'mcp db_check', warnEvidence),
      db_export_ddl: withReceipt(
        dbFlows.db_export_ddl,
        evidence,
        'mcp db_export_ddl',
        warnEvidence,
      ),
      db_generate: withReceipt(dbFlows.db_generate, evidence, 'mcp db_generate', warnEvidence),
      db_migrate: withReceipt(dbFlows.db_migrate, evidence, 'mcp db_migrate', warnEvidence),
      db_pull: withReceipt(dbFlows.db_pull, evidence, 'mcp db_pull', warnEvidence),
      find_export: withReceipt(
        exportSurfaceFlows.find_export,
        evidence,
        'mcp find_export',
        warnEvidence,
      ),
      list_package_exports: withReceipt(
        exportSurfaceFlows.list_package_exports,
        evidence,
        'mcp list_package_exports',
        warnEvidence,
      ),
      get_export: withReceipt(
        exportSurfaceFlows.get_export,
        evidence,
        'mcp get_export',
        warnEvidence,
      ),
      search_exports: withReceipt(
        exportSurfaceFlows.search_exports,
        evidence,
        'mcp search_exports',
        warnEvidence,
      ),
      get_app_status: withReceipt(
        createGetAppStatusFlow(
          snapshot,
          options.projectDoctor ?? new UnwiredProjectDoctor(),
          options.projectRoot ?? '.',
        ),
        evidence,
        'mcp get_app_status',
        warnEvidence,
      ),
      list_runs: withReceipt(createListRunsFlow(query), evidence, 'mcp list_runs', warnEvidence),
      get_run: withReceipt(createGetRunFlow(query), evidence, 'mcp get_run', warnEvidence),
      get_recent_errors: withReceipt(
        createGetRecentErrorsFlow(query),
        evidence,
        'mcp get_recent_errors',
        warnEvidence,
      ),
      get_last_job_result: withReceipt(
        createGetLastJobResultFlow(query),
        evidence,
        'mcp get_last_job_result',
        warnEvidence,
      ),
      analyze_service_performance: withReceipt(
        createAnalyzeServicePerformanceFlow(snapshot),
        evidence,
        'mcp analyze_service_performance',
        warnEvidence,
      ),
      analyze_db_bottlenecks: withReceipt(
        createAnalyzeDbBottlenecksFlow(snapshot, Date.now, options.dbMetrics),
        evidence,
        'mcp analyze_db_bottlenecks',
        warnEvidence,
      ),
      // Catalog enumeration describes the executor but diagnoses no project resource, so it is
      // intentionally receipt-exempt.
      list_commands: createListCommandsFlow(
        options.commandCatalog ?? new StaticCommandCatalog(),
        commandExecutor.identity,
      ),
      execute_command: withReceipt(
        createExecuteCommandFlow(
          commandExecutor,
          options.commandPolicy ?? DEFAULT_COMMAND_POLICY,
          { boundary: dbBoundary },
        ),
        evidence,
        'mcp execute_command',
        warnEvidence,
      ),
      doctor: withReceipt(
        createDoctorFlow(
          probe,
          environment,
          [
            new AspireDoctorFamily(),
            new ProjectWiringDoctorFamily(
              undefined,
              new SpawnCommandExecutor({
                cliCommand: commandExecutor.identity.command,
                mode: commandExecutor.identity.mode,
                version: commandExecutor.identity.version,
                outputTailBytes: 1_048_576,
              }),
            ),
            new PluginDoctorFamily(
              options.projectDoctor ?? new UnwiredProjectDoctor(),
            ),
          ],
          projectRoot,
          aspirePs,
        ),
        evidence,
        'mcp doctor',
        warnEvidence,
      ),
      record_drift: createRecordDriftFlow(evidence),
      list_api_services: withReceipt(
        createListApiServicesFlow(serviceDirectory),
        evidence,
        'mcp list_api_services',
        warnEvidence,
      ),
      list_service_operations: withReceipt(
        createListServiceOperationsFlow(serviceDirectory),
        evidence,
        'mcp list_service_operations',
        warnEvidence,
      ),
      get_operation_schema: withReceipt(
        createGetOperationSchemaFlow(serviceDirectory),
        evidence,
        'mcp get_operation_schema',
        warnEvidence,
      ),
    },
  });
}

function withReceipt(
  flow: ToolFlow,
  evidence: DiagnosticEvidencePort,
  command: string,
  warn: (message: string) => void,
): ToolFlow {
  return withFlowReceipt(flow, async (input, succeeded): Promise<void> => {
    const record = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const resource = typeof record.resource === 'string'
      ? record.resource
      : typeof record.service === 'string'
      ? record.service
      : 'project';
    try {
      await evidence.write({
        resource,
        command,
        timestamp: new Date().toISOString(),
        exitStatus: succeeded ? 0 : 1,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warn(
        `Warning: diagnostic evidence was not recorded for resource "${resource}"; ` +
          `record_drift will refuse until a successful diagnostic writes a receipt. ${reason}`,
      );
    }
  });
}

if (import.meta.main) await runMcpStdioServer();
