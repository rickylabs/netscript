/**
 * Authoritative build-time emission specification for the MySQL 8 `ns_workers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_WORKERS_MYSQL_INIT_SQL = `
CREATE TABLE IF NOT EXISTS \`ns_workers__job_definitions\` (
  \`id\` varchar(100) NOT NULL PRIMARY KEY,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`topic\` varchar(100) NOT NULL DEFAULT 'default',
  \`source\` varchar(20) NOT NULL DEFAULT 'database',
  \`plugin_id\` varchar(100),
  \`execution_type\` varchar(20) NOT NULL DEFAULT 'deno',
  \`entrypoint\` varchar(500),
  \`source_url\` varchar(1000),
  \`import_map_url\` varchar(1000),
  \`allowed_import_hosts\` json,
  \`task_id\` varchar(100),
  \`task_type\` varchar(20),
  \`wrapper_type\` varchar(50),
  \`wrapper_config\` json,
  \`schedule\` varchar(100),
  \`timezone\` varchar(50) NOT NULL DEFAULT 'UTC',
  \`timeout\` int NOT NULL DEFAULT 300000,
  \`max_retries\` int NOT NULL DEFAULT 3,
  \`retry_delay\` int NOT NULL DEFAULT 1000,
  \`priority\` int NOT NULL DEFAULT 50,
  \`max_concurrency\` int NOT NULL DEFAULT 1,
  \`persist\` tinyint(1) NOT NULL DEFAULT 1,
  \`enabled\` tinyint(1) NOT NULL DEFAULT 1,
  \`permissions\` json,
  \`tags\` json NOT NULL DEFAULT (JSON_ARRAY()),
  \`metadata\` json,
  \`retention\` json,
  \`signature\` json,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_workers__job_defs_topic_idx\` (\`topic\`),
  KEY \`ns_workers__job_defs_source_idx\` (\`source\`),
  KEY \`ns_workers__job_defs_plugin_id_idx\` (\`plugin_id\`),
  KEY \`ns_workers__job_defs_enabled_idx\` (\`enabled\`),
  KEY \`ns_workers__job_defs_schedule_idx\` (\`schedule\`),
  KEY \`ns_workers__job_defs_tags_mv_idx\` ((CAST(\`tags\` AS CHAR(128) ARRAY)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_workers__task_definitions\` (
  \`id\` varchar(100) NOT NULL PRIMARY KEY,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`type\` varchar(20) NOT NULL,
  \`source\` varchar(20) NOT NULL DEFAULT 'local',
  \`entrypoint\` varchar(500) NOT NULL,
  \`source_url\` varchar(1000),
  \`import_map_url\` varchar(1000),
  \`args\` json,
  \`cwd\` varchar(500),
  \`env\` json,
  \`timeout\` int NOT NULL DEFAULT 300000,
  \`permissions\` json,
  \`plugin_id\` varchar(100),
  \`inline_script\` text,
  \`runtime_config\` json,
  \`tags\` json NOT NULL DEFAULT (JSON_ARRAY()),
  \`metadata\` json,
  \`job_id\` varchar(100),
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_workers__task_defs_type_idx\` (\`type\`),
  KEY \`ns_workers__task_defs_source_idx\` (\`source\`),
  KEY \`ns_workers__task_defs_plugin_id_idx\` (\`plugin_id\`),
  KEY \`ns_workers__task_defs_tags_mv_idx\` ((CAST(\`tags\` AS CHAR(128) ARRAY))),
  CONSTRAINT \`ns_workers__task_defs_job_fk\` FOREIGN KEY (\`job_id\`) REFERENCES \`ns_workers__job_definitions\`(\`id\`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_workers__wrapper_types\` (
  \`type\` varchar(50) NOT NULL PRIMARY KEY,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`entrypoint\` varchar(500),
  \`plugin_id\` varchar(100),
  \`built_in\` tinyint(1) NOT NULL DEFAULT 0,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_workers__wrapper_types_plugin_id_idx\` (\`plugin_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_workers__job_execution_history\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`job_id\` varchar(100) NOT NULL,
  \`topic\` varchar(100) NOT NULL DEFAULT 'default',
  \`concept\` varchar(16) NOT NULL DEFAULT 'job',
  \`status\` varchar(20) NOT NULL,
  \`triggered_by\` varchar(20) NOT NULL,
  \`triggered_at\` datetime(3) NOT NULL,
  \`started_at\` datetime(3),
  \`completed_at\` datetime(3),
  \`exit_code\` int,
  \`duration\` int,
  \`error\` text,
  \`result\` json,
  \`record\` json NOT NULL,
  KEY \`ns_workers__job_exec_hist_job_id_idx\` (\`job_id\`),
  KEY \`ns_workers__job_exec_hist_status_idx\` (\`status\`),
  KEY \`ns_workers__job_exec_hist_trig_at_idx\` (\`triggered_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_workers__worker_idempotency\` (
  \`key\` varchar(255) NOT NULL PRIMARY KEY,
  \`state\` varchar(20) NOT NULL,
  \`owner_token\` varchar(255),
  \`concept\` varchar(16) NOT NULL,
  \`target_id\` varchar(200) NOT NULL,
  \`execution_id\` varchar(255),
  \`message_id\` varchar(255),
  \`applied_metadata\` json,
  \`quarantine_record\` json,
  \`pending_completion\` tinyint(1) NOT NULL DEFAULT 0,
  \`settled_message_id\` varchar(255),
  \`expires_at\` datetime(3),
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_workers__idemp_state_idx\` (\`state\`),
  KEY \`ns_workers__idemp_expires_at_idx\` (\`expires_at\`),
  KEY \`ns_workers__idemp_settled_msg_idx\` (\`settled_message_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Authoritative `emitSpace` specification for `ns_workers` on MySQL 8. */
export const nsWorkersMysqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_workers',
  dialect: 'mysql',
  dependsOn: [],
  rls: false,
  entities: {
    JobDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      topic: { kind: 'string', min: 1, max: 100 },
      source: { kind: 'enum', values: ['local', 'plugin', 'database', 'remote'] },
      executionType: { kind: 'enum', values: ['deno', 'wrapper'] },
      timezone: { kind: 'string', min: 1, max: 50 },
      timeout: { kind: 'integer' },
      maxRetries: { kind: 'integer' },
      enabled: { kind: 'boolean' },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    TaskDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      type: { kind: 'string', min: 1, max: 20 },
      source: { kind: 'string', min: 1, max: 20 },
      entrypoint: { kind: 'string', min: 1, max: 500 },
      timeout: { kind: 'integer' },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    JobExecutionHistory: {
      id: { kind: 'string', min: 1, max: 191 },
      jobId: { kind: 'string', min: 1, max: 100 },
      status: { kind: 'string', min: 1, max: 20 },
      triggeredBy: { kind: 'string', min: 1, max: 20 },
      triggeredAt: { kind: 'timestamp' },
      exitCode: { kind: 'integer', nullable: true },
      duration: { kind: 'integer', nullable: true },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_WORKERS_MYSQL_INIT_SQL }],
});
