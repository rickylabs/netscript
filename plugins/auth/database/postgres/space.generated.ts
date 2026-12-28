// deno-fmt-ignore-file
import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';
export type AuthAccountRow = { readonly "accountId": string; readonly "createdAt": Date; readonly "id": string; readonly "providerId": string; readonly "scope": string | null; readonly "updatedAt": Date; readonly "userId": string };
export type { AuthAccountSchemaValue as AuthAccountDto } from './dto.ts';
export type AuthSessionRow = { readonly "createdAt": Date; readonly "expiresAt": Date; readonly "id": string; readonly "ipAddress": string | null; readonly "token": string; readonly "updatedAt": Date; readonly "userAgent": string | null; readonly "userId": string };
export type { AuthSessionSchemaValue as AuthSessionDto } from './dto.ts';
export type AuthUserRow = { readonly "createdAt": Date; readonly "email": string; readonly "emailVerified": boolean; readonly "id": string; readonly "image": string | null; readonly "name": string; readonly "updatedAt": Date };
export type { AuthUserSchemaValue as AuthUserDto } from './dto.ts';
export type AuthVerificationRow = { readonly "createdAt": Date; readonly "expiresAt": Date; readonly "id": string; readonly "identifier": string; readonly "updatedAt": Date; readonly "value": string };
export type { AuthVerificationSchemaValue as AuthVerificationDto } from './dto.ts';
export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace("ns_auth", {
  schema, migrations, dependsOn: [], rls: { enabled: false },
});
