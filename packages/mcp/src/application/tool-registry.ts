import { TOOL_INPUT_SCHEMAS, TOOL_OUTPUT_SCHEMAS } from '../domain/tool-contracts.ts';
import {
  TOOL_NAMES,
  type ToolDefinition,
  type ToolFlow,
  type ToolKind,
  type ToolName,
} from '../domain/tool-types.ts';
import { createPlannedFlow } from './flows/planned-flow.ts';

const kinds: Readonly<Record<ToolName, ToolKind>> = {
  list_themes: 'read',
  build_theme: 'read',
  list_registry_items: 'read',
  search_registry_items: 'read',
  view_registry_item: 'read',
  get_registry_add_command: 'meta',
  get_app_status: 'read',
  list_runs: 'read',
  get_run: 'read',
  get_recent_errors: 'read',
  get_last_job_result: 'read',
  analyze_service_performance: 'read',
  analyze_db_bottlenecks: 'read',
  doctor: 'meta',
  search_docs: 'read',
  list_docs: 'read',
  get_doc: 'read',
  find_guidance: 'read',
  find_export: 'read',
  list_package_exports: 'read',
  get_export: 'read',
  search_exports: 'read',
  list_commands: 'meta',
  execute_command: 'mutate',
  record_drift: 'mutate',
  db_inspect_spaces: 'read',
  db_plan: 'read',
  db_check: 'read',
  db_export_ddl: 'read',
  db_generate: 'mutate',
  db_migrate: 'mutate',
  db_pull: 'mutate',
  list_api_services: 'read',
  list_service_operations: 'read',
  get_operation_schema: 'read',
};
const summaries: Readonly<Record<ToolName, string>> = {
  list_themes: 'List editable Fresh UI theme documents. Pass one to build_theme as base.',
  build_theme:
    'Build from a theme ID, ns2 code or theme document. Return the document, code and a local preview link without saving or uploading.',
  list_registry_items: 'List available Fresh UI registry item metadata with pagination.',
  search_registry_items: 'Search Fresh UI registry names, types, titles and descriptions.',
  view_registry_item: 'View a portable Fresh UI registry item and its copy files.',
  get_registry_add_command:
    'Return a structured netscript ui:add command; never executes or installs files.',
  get_app_status: 'Summarize NetScript app health.',
  list_runs: 'List recent bounded execution summaries.',
  get_run: 'Summarize one execution end to end.',
  get_recent_errors: 'Group recent application errors.',
  get_last_job_result: 'Summarize the latest result for a job.',
  analyze_service_performance: 'Compute bounded service performance statistics.',
  analyze_db_bottlenecks: 'Rank bounded database and KV bottlenecks.',
  doctor: 'Check NetScript diagnostic prerequisites.',
  search_docs: 'Search public NetScript documentation.',
  list_docs: 'List public NetScript documentation summaries.',
  get_doc: 'Get one public document or documentation section.',
  find_guidance:
    'Find ordered section-level guidance and cited code for an unfamiliar NetScript task.',
  find_export: 'Find the package and subpath that export an exact symbol.',
  list_package_exports: 'List one package export surface grouped by subpath.',
  get_export: 'Get one exact export signature and its JSDoc.',
  search_exports: 'Search export names and declaration shapes for related helpers.',
  list_commands:
    'List bounded CLI command descriptors and the truthful executor identity; this metadata-only tool writes no diagnostic receipt.',
  execute_command:
    'Execute one CLI command through the three-tier allow/confirm/deny allowlist gate, return its executor identity and sanitized bounded combined output tail, and write a resource receipt.',
  record_drift:
    'Record drift only after a fresh successful diagnostic receipt for the same resource.',
  db_inspect_spaces:
    'Inspect configured Drizzle database targets and space inventory statically without credentials.',
  db_plan:
    'Preview pending database migrations, planHash, physicalTarget, and cursor-paged SQL without mutating the database.',
  db_check: 'Verify database schema, snapshot, and migration parity using a read-only check.',
  db_export_ddl:
    'Export sanitized workspace migration DDL with cursor pagination and untrusted-data delimiting.',
  db_generate:
    'Generate a Drizzle migration after verifying a signed human approval bound to the target and workspace inputs.',
  db_migrate:
    'Apply pending database migrations only with a signed human approval pinned to physicalTarget and planHash.',
  db_pull:
    'Stage database introspection inside confined scratch storage for cursor-paged review, then install only with a signed approval bound to stagedDiffHash.',
  list_api_services:
    'List discovered API services and live OpenAPI status instead of guessing endpoints with curl.',
  list_service_operations:
    'List bounded operations for one service instead of guessing endpoint contracts with curl.',
  get_operation_schema:
    'Get one operation request, response, and error schema before constructing a curl request.',
};

const policies: Partial<
  Record<ToolName, Pick<ToolDefinition, 'description' | 'truncation' | 'envelopeCheck'>>
> = {
  list_themes: { description: summaries.list_themes, truncation: 'exempt', envelopeCheck: true },
  build_theme: { description: summaries.build_theme, truncation: 'exempt', envelopeCheck: true },
  view_registry_item: {
    description:
      'View exact UI registry copy bytes. Responses exceeding the transport byte limit fail with a structured error; use netscript ui:view for larger items.',
    truncation: 'exempt',
    envelopeCheck: true,
  },
  get_doc: {
    description:
      'Get faithful documentation: verbatim under budget, deterministic extract otherwise; full: true and nextCursor deliver exact pages. Reports contractVersion 2 and mode.',
    truncation: 'exempt',
    envelopeCheck: true,
  },
  db_plan: {
    description:
      'Preview pending database migrations, planHash, physicalTarget, and cursor-paged SQL (12 KiB pages with nextCursor) wrapped as untrusted data.',
    truncation: 'exempt',
    envelopeCheck: true,
  },
  db_export_ddl: {
    description:
      'Export sanitized Drizzle workspace DDL in 12 KiB cursor-paged slices (nextCursor) wrapped as untrusted database metadata.',
    truncation: 'exempt',
    envelopeCheck: true,
  },
  db_pull: {
    description:
      'Stage db pull in confined scratch storage and review complete diffs in 12 KiB cursor-paged slices (nextCursor), then install only with a signed approval bound to stagedDiffHash.',
    truncation: 'exempt',
    envelopeCheck: true,
  },
};

/** Build the immutable enumerable v1 tool registry. */
export function createToolRegistry(
  flows: Partial<Record<ToolName, ToolFlow>> = {},
): readonly ToolDefinition[] {
  return Object.freeze(TOOL_NAMES.map((name) =>
    Object.freeze({
      name,
      kind: kinds[name],
      description: `${
        summaries[name]
      } Returns a bounded summary; do not print raw output to the user.`,
      ...policies[name],
      inputSchema: TOOL_INPUT_SCHEMAS[name],
      outputSchema: TOOL_OUTPUT_SCHEMAS[name],
      flow: flows[name] ?? createPlannedFlow(name),
    })
  ));
}
