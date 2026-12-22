import type { JsonSchema } from '../schema.ts';
import { CLI_EXECUTION_IDENTITY_JSON_SCHEMA } from '../command-executor-port.ts';

const objectSchema = (
  properties: Record<string, unknown> = {},
  required: string[] = [],
): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const stringProperty = { type: 'string' } as const;
const hex64Property = { type: 'string', minLength: 64, maxLength: 64 } as const;

/** JSON Schema for a cryptographically signed human approval payload. */
export const SIGNED_COMMAND_APPROVAL_SCHEMA: JsonSchema = objectSchema({
  version: { const: 1 },
  binding: objectSchema({
    principal: { type: 'string', minLength: 1, maxLength: 128 },
    physicalTarget: { type: 'string', minLength: 1, maxLength: 512 },
    environment: { type: 'string', minLength: 1, maxLength: 128 },
    command: { type: 'string', minLength: 1, maxLength: 128 },
    argsDigest: hex64Property,
    artifactKind: { enum: ['planHash', 'stagedDiffHash', 'commandArgsHash'] },
    artifactHash: hex64Property,
    expiresAt: { type: 'string', minLength: 1, maxLength: 64 },
    nonce: { type: 'string', minLength: 8, maxLength: 128 },
  }, [
    'principal',
    'physicalTarget',
    'environment',
    'command',
    'argsDigest',
    'artifactKind',
    'artifactHash',
    'expiresAt',
    'nonce',
  ]),
  signature: hex64Property,
}, ['version', 'binding', 'signature']);

/** JSON Schema for untrusted database-originated metadata envelopes. */
export const UNTRUSTED_DB_TEXT_SCHEMA: JsonSchema = objectSchema({
  untrustedData: { const: true },
  dataOrigin: { const: 'database_metadata' },
  content: stringProperty,
}, ['untrustedData', 'dataOrigin', 'content']);

const approvalAuditShape: JsonSchema = objectSchema({
  principal: stringProperty,
  physicalTarget: stringProperty,
  environment: stringProperty,
  artifactKind: { enum: ['planHash', 'stagedDiffHash', 'commandArgsHash'] },
  artifactHash: hex64Property,
  nonce: stringProperty,
}, ['principal', 'physicalTarget', 'environment', 'artifactKind', 'artifactHash', 'nonce']);

const targetNameProperty = { type: 'string', minLength: 1, maxLength: 128 } as const;
const cursorProperty = { type: 'string', minLength: 1, maxLength: 128 } as const;

/** Input schema for `execute_command`, including optional signed approval for `confirm`-tier commands. */
export const EXECUTE_COMMAND_INPUT_SHAPE: JsonSchema = objectSchema({
  command: stringProperty,
  args: { type: 'array', items: stringProperty, maxItems: 32 },
  resource: stringProperty,
  approval: SIGNED_COMMAND_APPROVAL_SCHEMA,
}, ['command']);

/** Output schema for `execute_command`. */
export const EXECUTE_COMMAND_OUTPUT_SHAPE: JsonSchema = objectSchema({
  executor: CLI_EXECUTION_IDENTITY_JSON_SCHEMA,
  status: { enum: ['pass', 'fail'] },
  exitCode: { type: 'integer' },
  durationMs: { type: 'number' },
  outputTail: stringProperty,
  truncated: { type: 'boolean' },
  timedOut: { type: 'boolean' },
  approvalAudit: approvalAuditShape,
}, ['executor', 'status', 'exitCode', 'durationMs', 'outputTail', 'truncated', 'timedOut']);

/** Names of the seven governed database control-plane MCP tools. */
export type GovernedDbToolName =
  | 'db_inspect_spaces'
  | 'db_plan'
  | 'db_check'
  | 'db_export_ddl'
  | 'db_generate'
  | 'db_migrate'
  | 'db_pull';

/** Input JSON Schemas for all seven governed database tools. */
export const DB_TOOL_INPUT_SHAPES: Readonly<Record<GovernedDbToolName, JsonSchema>> = {
  db_inspect_spaces: objectSchema({
    target: targetNameProperty,
  }),
  db_plan: objectSchema({
    target: targetNameProperty,
    cursor: cursorProperty,
  }),
  db_check: objectSchema({
    target: targetNameProperty,
  }),
  db_export_ddl: objectSchema({
    target: targetNameProperty,
    space: { type: 'string', minLength: 1, maxLength: 64 },
    cursor: cursorProperty,
  }),
  db_generate: objectSchema({
    target: targetNameProperty,
    name: { type: 'string', minLength: 1, maxLength: 128 },
    approval: SIGNED_COMMAND_APPROVAL_SCHEMA,
  }),
  db_migrate: objectSchema({
    target: targetNameProperty,
    expectedDigest: hex64Property,
    approval: SIGNED_COMMAND_APPROVAL_SCHEMA,
  }),
  db_pull: objectSchema({
    action: { enum: ['stage', 'install'] },
    target: targetNameProperty,
    space: { type: 'string', minLength: 1, maxLength: 64 },
    stageId: { type: 'string', minLength: 8, maxLength: 64 },
    cursor: cursorProperty,
    approval: SIGNED_COMMAND_APPROVAL_SCHEMA,
  }, ['action']),
};

/** Output JSON Schemas for all seven governed database tools. */
export const DB_TOOL_OUTPUT_SHAPES: Readonly<Record<GovernedDbToolName, JsonSchema>> = {
  db_inspect_spaces: objectSchema({
    targets: {
      type: 'array',
      maxItems: 32,
      items: objectSchema({
        configKey: stringProperty,
        name: stringProperty,
        driver: stringProperty,
        engine: stringProperty,
        physicalTarget: stringProperty,
        roleScoped: { type: 'boolean' },
        spaces: {
          type: 'array',
          maxItems: 64,
          items: objectSchema({
            id: stringProperty,
            hasSchema: { type: 'boolean' },
            hasSnapshot: { type: 'boolean' },
            hasMigrationsModule: { type: 'boolean' },
            migrationCount: { type: 'integer', minimum: 0 },
          }, ['id', 'hasSchema', 'hasSnapshot', 'hasMigrationsModule', 'migrationCount']),
        },
      }, ['configKey', 'name', 'driver', 'engine', 'physicalTarget', 'roleScoped', 'spaces']),
    },
  }, ['targets']),
  db_plan: objectSchema({
    target: stringProperty,
    physicalTarget: stringProperty,
    environment: stringProperty,
    planHash: hex64Property,
    baselineDigest: stringProperty,
    pendingCount: { type: 'integer', minimum: 0 },
    spaceIds: { type: 'array', maxItems: 64, items: stringProperty },
    migrations: {
      type: 'array',
      maxItems: 500,
      items: objectSchema({
        spaceId: stringProperty,
        id: stringProperty,
        checksum: stringProperty,
        statementCount: { type: 'integer', minimum: 0 },
      }, ['spaceId', 'id', 'checksum', 'statementCount']),
    },
    sql: UNTRUSTED_DB_TEXT_SCHEMA,
    totalBytes: { type: 'integer', minimum: 0 },
    nextCursor: cursorProperty,
  }, [
    'target',
    'physicalTarget',
    'environment',
    'planHash',
    'baselineDigest',
    'pendingCount',
    'spaceIds',
    'migrations',
    'sql',
    'totalBytes',
  ]),
  db_check: objectSchema({
    target: stringProperty,
    physicalTarget: stringProperty,
    status: { enum: ['pass', 'fail'] },
    driftDetected: { type: 'boolean' },
    diagnostics: UNTRUSTED_DB_TEXT_SCHEMA,
    summary: stringProperty,
  }, ['target', 'physicalTarget', 'status', 'driftDetected', 'diagnostics', 'summary']),
  db_export_ddl: objectSchema({
    target: stringProperty,
    physicalTarget: stringProperty,
    spaceIds: { type: 'array', maxItems: 64, items: stringProperty },
    ddlHash: hex64Property,
    ddl: UNTRUSTED_DB_TEXT_SCHEMA,
    totalBytes: { type: 'integer', minimum: 0 },
    nextCursor: cursorProperty,
  }, ['target', 'physicalTarget', 'spaceIds', 'ddlHash', 'ddl', 'totalBytes']),
  db_generate: objectSchema({
    target: stringProperty,
    physicalTarget: stringProperty,
    status: { enum: ['pass', 'fail'] },
    summary: stringProperty,
    outputTail: stringProperty,
    approvalAudit: approvalAuditShape,
  }, ['target', 'physicalTarget', 'status', 'summary', 'outputTail', 'approvalAudit']),
  db_migrate: objectSchema({
    target: stringProperty,
    physicalTarget: stringProperty,
    planHash: hex64Property,
    status: { enum: ['pass', 'fail'] },
    appliedCount: { type: 'integer', minimum: 0 },
    summary: stringProperty,
    outputTail: stringProperty,
    approvalAudit: approvalAuditShape,
  }, [
    'target',
    'physicalTarget',
    'planHash',
    'status',
    'appliedCount',
    'summary',
    'outputTail',
    'approvalAudit',
  ]),
  db_pull: objectSchema({
    action: { enum: ['stage', 'install'] },
    target: stringProperty,
    physicalTarget: stringProperty,
    environment: stringProperty,
    space: stringProperty,
    stageId: stringProperty,
    destinationDir: stringProperty,
    stagedDiffHash: hex64Property,
    fileCount: { type: 'integer', minimum: 0 },
    files: { type: 'array', maxItems: 500, items: stringProperty },
    diff: UNTRUSTED_DB_TEXT_SCHEMA,
    totalBytes: { type: 'integer', minimum: 0 },
    nextCursor: cursorProperty,
    installed: { type: 'boolean' },
    approvalAudit: approvalAuditShape,
  }, [
    'action',
    'target',
    'physicalTarget',
    'environment',
    'space',
    'stageId',
    'destinationDir',
    'stagedDiffHash',
    'fileCount',
    'files',
    'installed',
  ]),
};
