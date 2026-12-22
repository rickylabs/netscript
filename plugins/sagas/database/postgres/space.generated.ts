// deno-fmt-ignore-file
import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';
export type NetScriptCommandOutboxRow = { readonly "attemptCount": number; readonly "availableAt": Date; readonly "commandName": string; readonly "commandVersion": number; readonly "correlationId": string; readonly "dedupeKey": string; readonly "destination": string; readonly "executionId": string; readonly "id": string; readonly "payloadJson": string; readonly "topic": string };
export type { NetScriptCommandOutboxSchemaValue as NetScriptCommandOutboxDto } from './dto.ts';
export type SagaInstanceRow = { readonly "correlationId": string; readonly "createdAt": Date; readonly "id": string; readonly "isCompleted": boolean; readonly "sagaName": string; readonly "status": "pending" | "running" | "completed" | "failed" | "compensating" | "compensated" | "cancelled"; readonly "updatedAt": Date; readonly "version": number };
export type { SagaInstanceSchemaValue as SagaInstanceDto } from './dto.ts';
export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace("ns_sagas", {
  schema, migrations, dependsOn: [], rls: { enabled: false },
});
