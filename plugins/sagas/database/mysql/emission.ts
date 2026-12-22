/**
 * Authoritative build-time emission specification for the MySQL 8 `ns_sagas` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_SAGAS_MYSQL_INIT_SQL = `
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_runtime_state\` (
  \`instance_id\` varchar(200) NOT NULL PRIMARY KEY,
  \`saga_id\` varchar(100) NOT NULL,
  \`version\` int NOT NULL,
  \`envelope\` json NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_sagas__saga_runtime_state_saga_id_idx\` (\`saga_id\`),
  KEY \`ns_sagas__saga_runtime_state_updated_at_idx\` (\`updated_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_runtime_transition\` (
  \`instance_id\` varchar(200) NOT NULL,
  \`version\` int NOT NULL,
  \`record\` json NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (\`instance_id\`, \`version\`),
  KEY \`ns_sagas__saga_runtime_transition_inst_idx\` (\`instance_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_runtime_correlation\` (
  \`id\` char(36) NOT NULL PRIMARY KEY,
  \`saga_id\` varchar(100) NOT NULL,
  \`correlation_key\` varchar(200) NOT NULL,
  \`instance_id\` varchar(200) NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY \`ns_sagas__saga_runtime_corr_saga_key\` (\`saga_id\`, \`correlation_key\`),
  KEY \`ns_sagas__saga_runtime_corr_inst_idx\` (\`instance_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_runtime_command_applied_key\` (
  \`instance_id\` varchar(200) NOT NULL,
  \`key_hash\` varchar(64) NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (\`instance_id\`, \`key_hash\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_instances\` (
  \`id\` varchar(100) NOT NULL,
  \`saga_name\` varchar(100) NOT NULL,
  \`correlation_id\` varchar(100) NOT NULL,
  \`version\` int NOT NULL DEFAULT 1,
  \`status\` varchar(20) NOT NULL DEFAULT 'running',
  \`is_completed\` tinyint(1) NOT NULL DEFAULT 0,
  \`state\` json NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (\`saga_name\`, \`id\`),
  CONSTRAINT \`ns_sagas__saga_instances_status_chk\` CHECK (\`status\` IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled')),
  KEY \`ns_sagas__saga_instances_corr_idx\` (\`saga_name\`, \`correlation_id\`),
  KEY \`ns_sagas__saga_instances_completed_idx\` (\`saga_name\`, \`is_completed\`),
  KEY \`ns_sagas__saga_instances_status_idx\` (\`saga_name\`, \`status\`),
  KEY \`ns_sagas__saga_instances_updated_idx\` (\`updated_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_definitions\` (
  \`name\` varchar(100) NOT NULL PRIMARY KEY,
  \`display_name\` varchar(255) NOT NULL,
  \`description\` text,
  \`group_name\` varchar(100),
  \`source\` varchar(20) NOT NULL DEFAULT 'code',
  \`plugin_id\` varchar(100),
  \`handled_types\` json,
  \`initial_state\` json,
  \`enabled\` tinyint(1) NOT NULL DEFAULT 1,
  \`tags\` json NOT NULL DEFAULT (JSON_ARRAY()),
  \`metadata\` json,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_sagas__saga_definitions_source_idx\` (\`source\`),
  KEY \`ns_sagas__saga_definitions_group_idx\` (\`group_name\`),
  KEY \`ns_sagas__saga_definitions_enabled_idx\` (\`enabled\`),
  KEY \`ns_sagas__saga_definitions_tags_mv_idx\` ((CAST(\`tags\` AS CHAR(128) ARRAY)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__saga_execution_history\` (
  \`id\` char(36) NOT NULL PRIMARY KEY,
  \`saga_name\` varchar(100) NOT NULL,
  \`saga_id\` varchar(100) NOT NULL,
  \`correlation_id\` varchar(100) NOT NULL,
  \`message_type\` varchar(100) NOT NULL,
  \`message_id\` varchar(100),
  \`previous_state\` json,
  \`new_state\` json NOT NULL,
  \`outcome\` varchar(20) NOT NULL,
  \`error\` text,
  \`duration\` int,
  \`transition_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_sagas__saga_exec_hist_saga_idx\` (\`saga_name\`, \`saga_id\`),
  KEY \`ns_sagas__saga_exec_hist_corr_idx\` (\`saga_name\`, \`correlation_id\`),
  KEY \`ns_sagas__saga_exec_hist_trans_idx\` (\`transition_at\`),
  KEY \`ns_sagas__saga_exec_hist_outcome_idx\` (\`outcome\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_sagas__netscript_command_outbox\` (
  \`id\` varchar(255) NOT NULL PRIMARY KEY,
  \`execution_id\` varchar(255) NOT NULL,
  \`command_name\` varchar(255) NOT NULL,
  \`command_version\` int NOT NULL,
  \`destination\` varchar(255) NOT NULL,
  \`topic\` varchar(255) NOT NULL,
  \`payload_json\` text NOT NULL,
  \`dedupe_key\` varchar(255) NOT NULL,
  \`correlation_id\` varchar(255) NOT NULL,
  \`traceparent\` text,
  \`tracestate\` text,
  \`available_at\` datetime(3) NOT NULL,
  \`attempt_count\` int NOT NULL DEFAULT 0,
  \`claim_token\` varchar(255),
  \`claim_until\` datetime(3),
  \`published_at\` datetime(3),
  \`terminal_at\` datetime(3),
  \`last_failure\` text,
  \`acceptance_identity\` varchar(256),
  \`accepted_at\` datetime(3),
  CONSTRAINT \`ns_sagas__outbox_attempt_chk\` CHECK (\`attempt_count\` >= 0),
  CONSTRAINT \`ns_sagas__outbox_acceptance_chk\` CHECK ((\`acceptance_identity\` IS NULL AND \`accepted_at\` IS NULL) OR (\`acceptance_identity\` IS NOT NULL AND \`accepted_at\` IS NOT NULL)),
  CONSTRAINT \`ns_sagas__outbox_lease_chk\` CHECK ((\`claim_token\` IS NULL AND \`claim_until\` IS NULL) OR (\`claim_token\` IS NOT NULL AND \`claim_until\` IS NOT NULL)),
  KEY \`ns_sagas__command_outbox_due\` (\`published_at\`, \`terminal_at\`, \`available_at\`, \`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Authoritative `emitSpace` specification for `ns_sagas` on MySQL 8. */
export const nsSagasMysqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_sagas',
  dialect: 'mysql',
  dependsOn: [],
  rls: false,
  entities: {
    SagaInstance: {
      id: { kind: 'string', min: 1, max: 100 },
      sagaName: { kind: 'string', min: 1, max: 100 },
      correlationId: { kind: 'string', min: 1, max: 100 },
      version: { kind: 'integer' },
      status: {
        kind: 'enum',
        values: [
          'pending',
          'running',
          'completed',
          'failed',
          'compensating',
          'compensated',
          'cancelled',
        ],
      },
      isCompleted: { kind: 'boolean' },
      createdAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
    NetScriptCommandOutbox: {
      id: { kind: 'string', min: 1, max: 255 },
      executionId: { kind: 'string', min: 1, max: 255 },
      commandName: { kind: 'string', min: 1, max: 255 },
      commandVersion: { kind: 'integer' },
      destination: { kind: 'string', min: 1, max: 255 },
      topic: { kind: 'string', min: 1, max: 255 },
      payloadJson: { kind: 'string', min: 1, max: 1_048_576 },
      dedupeKey: { kind: 'string', min: 1, max: 255 },
      correlationId: { kind: 'string', min: 1, max: 255 },
      availableAt: { kind: 'timestamp' },
      attemptCount: { kind: 'integer' },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_SAGAS_MYSQL_INIT_SQL }],
});
