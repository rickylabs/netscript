// deno-fmt-ignore-file
import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';
export type JobDefinitionRow = { readonly "enabled": boolean; readonly "executionType": "deno" | "wrapper"; readonly "id": string; readonly "maxRetries": number; readonly "name": string; readonly "source": "local" | "plugin" | "database" | "remote"; readonly "tags": ReadonlyArray<string>; readonly "timeout": number; readonly "timezone": string; readonly "topic": string };
export type { JobDefinitionSchemaValue as JobDefinitionDto } from './dto.ts';
export type JobExecutionHistoryRow = { readonly "duration": number | null; readonly "exitCode": number | null; readonly "id": string; readonly "jobId": string; readonly "status": string; readonly "triggeredAt": Date; readonly "triggeredBy": string };
export type { JobExecutionHistorySchemaValue as JobExecutionHistoryDto } from './dto.ts';
export type TaskDefinitionRow = { readonly "entrypoint": string; readonly "id": string; readonly "name": string; readonly "source": string; readonly "tags": ReadonlyArray<string>; readonly "timeout": number; readonly "type": string };
export type { TaskDefinitionSchemaValue as TaskDefinitionDto } from './dto.ts';
export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace("ns_workers", {
  schema, migrations, dependsOn: [], rls: { enabled: false },
});
