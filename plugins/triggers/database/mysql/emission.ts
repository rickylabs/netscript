/**
 * Authoritative build-time emission specification for the MySQL 8 `ns_triggers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_TRIGGERS_MYSQL_INIT_SQL = `
CREATE TABLE IF NOT EXISTS \`ns_triggers__trigger_events\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`trigger_id\` varchar(100) NOT NULL,
  \`trigger_type\` varchar(50) NOT NULL,
  \`status\` varchar(20) NOT NULL,
  \`attempt\` int NOT NULL DEFAULT 1,
  \`payload\` json,
  \`content_hash\` varchar(64),
  \`idempotency_key\` varchar(256),
  \`request_headers\` json,
  \`traceparent\` text,
  \`tracestate\` text,
  \`metadata\` json,
  \`action_results\` json,
  \`error\` text,
  \`detected_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_triggers__events_trigger_id_idx\` (\`trigger_id\`),
  KEY \`ns_triggers__events_status_idx\` (\`status\`),
  KEY \`ns_triggers__events_trigger_type_idx\` (\`trigger_type\`),
  KEY \`ns_triggers__events_created_at_idx\` (\`created_at\`),
  KEY \`ns_triggers__events_trigger_status_idx\` (\`trigger_id\`, \`status\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS \`ns_triggers__trigger_definitions\` (
  \`id\` varchar(100) NOT NULL PRIMARY KEY,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`type\` varchar(50) NOT NULL,
  \`enabled\` tinyint(1) NOT NULL DEFAULT 1,
  \`topic\` varchar(100) NOT NULL DEFAULT 'default',
  \`tags\` json NOT NULL DEFAULT (JSON_ARRAY()),
  \`source\` varchar(20) NOT NULL DEFAULT 'code',
  \`config\` json,
  \`metadata\` json,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_triggers__defs_type_idx\` (\`type\`),
  KEY \`ns_triggers__defs_enabled_idx\` (\`enabled\`),
  KEY \`ns_triggers__defs_topic_idx\` (\`topic\`),
  KEY \`ns_triggers__defs_source_idx\` (\`source\`),
  KEY \`ns_triggers__defs_tags_mv_idx\` ((CAST(\`tags\` AS CHAR(128) ARRAY)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS \`ns_triggers__trigger_idempotency\` (
  \`key\` varchar(255) NOT NULL PRIMARY KEY,
  \`state\` varchar(20) NOT NULL,
  \`owner_token\` varchar(64),
  \`expires_at\` datetime(3) NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_triggers__idemp_state_idx\` (\`state\`),
  KEY \`ns_triggers__idemp_expires_at_idx\` (\`expires_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS \`ns_triggers__trigger_dlq\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`trigger_id\` varchar(100) NOT NULL,
  \`event\` json NOT NULL,
  \`reason\` text NOT NULL,
  \`failed_at\` datetime(3) NOT NULL,
  \`attempts\` int NOT NULL,
  \`replayed_at\` datetime(3),
  KEY \`ns_triggers__dlq_trigger_id_idx\` (\`trigger_id\`),
  KEY \`ns_triggers__dlq_failed_at_idx\` (\`failed_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
`;

/** Authoritative `emitSpace` specification for `ns_triggers` on MySQL 8. */
export const nsTriggersMysqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_triggers',
  dialect: 'mysql',
  dependsOn: [],
  rls: false,
  entities: {
    TriggerEvent: {
      id: { kind: 'string', min: 1, max: 191 },
      triggerId: { kind: 'string', min: 1, max: 100 },
      triggerType: { kind: 'string', min: 1, max: 50 },
      status: { kind: 'string', min: 1, max: 20 },
      attempt: { kind: 'integer' },
      detectedAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
    TriggerDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      type: { kind: 'string', min: 1, max: 50 },
      enabled: { kind: 'boolean' },
      topic: { kind: 'string', min: 1, max: 100 },
      source: { kind: 'string', min: 1, max: 20 },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    TriggerDlq: {
      id: { kind: 'string', min: 1, max: 191 },
      triggerId: { kind: 'string', min: 1, max: 100 },
      reason: { kind: 'string', min: 1, max: 4096 },
      failedAt: { kind: 'timestamp' },
      attempts: { kind: 'integer' },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_TRIGGERS_MYSQL_INIT_SQL }],
});
