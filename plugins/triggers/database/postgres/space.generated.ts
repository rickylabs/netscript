// deno-fmt-ignore-file
import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';
export type TriggerDefinitionRow = { readonly "enabled": boolean; readonly "id": string; readonly "name": string; readonly "source": string; readonly "tags": ReadonlyArray<string>; readonly "topic": string; readonly "type": string };
export type { TriggerDefinitionSchemaValue as TriggerDefinitionDto } from './dto.ts';
export type TriggerDlqRow = { readonly "attempts": number; readonly "failedAt": Date; readonly "id": string; readonly "reason": string; readonly "triggerId": string };
export type { TriggerDlqSchemaValue as TriggerDlqDto } from './dto.ts';
export type TriggerEventRow = { readonly "attempt": number; readonly "detectedAt": Date; readonly "id": string; readonly "status": string; readonly "triggerId": string; readonly "triggerType": string; readonly "updatedAt": Date };
export type { TriggerEventSchemaValue as TriggerEventDto } from './dto.ts';
export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace("ns_triggers", {
  schema, migrations, dependsOn: [], rls: { enabled: false },
});
