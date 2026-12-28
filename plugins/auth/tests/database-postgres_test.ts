import { assertEquals } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { evaluateDatabaseSpaceCondition } from '@netscript/plugin';
import { authPlugin } from '../mod.ts';
import {
  AuthUserSchema,
  nsAuthMigrations,
  nsAuthSchema,
  nsAuthSpace,
} from '../database/postgres/mod.ts';
import { nsAuthSpaceEmission } from '../database/postgres/emission.ts';
import { AUTH_DATABASE_SPACE_ID, createAuthAdapterPlugin } from '../src/adapter/plugin.ts';

Deno.test('ns_auth generated files match deterministic emitSpace output byte-for-byte', async () => {
  const base = new URL('../database/postgres/', import.meta.url);
  const files = {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
  };
  await verifyEmission(nsAuthSpaceEmission, files);

  assertEquals(nsAuthSpace.id, 'ns_auth');
  assertEquals(nsAuthSpace.dialect, 'postgres');
  assertEquals(nsAuthMigrations.length, 1);
  assertEquals('authUsers' in nsAuthSchema, true);
  assertEquals('authSessions' in nsAuthSchema, true);
  assertEquals('authAccounts' in nsAuthSchema, true);
  assertEquals('authVerifications' in nsAuthSchema, true);

  const parsed = AuthUserSchema.parse({
    id: 'usr_1',
    name: 'Ada',
    email: 'ada@example.com',
    emailVerified: true,
    image: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
  });
  assertEquals(parsed.email, 'ada@example.com');
});

Deno.test('ns_auth database space contribution is conditional on NETSCRIPT_AUTH_BACKEND=better-auth', () => {
  const spaceContribution = authPlugin.contributions.databaseSpaces?.find(
    (entry) => entry.id === 'ns_auth',
  );
  assertEquals(spaceContribution?.module, '@netscript/plugin-auth/database/postgres');
  assertEquals(spaceContribution?.export, 'nsAuthSpace');
  assertEquals(
    evaluateDatabaseSpaceCondition(spaceContribution!, { NETSCRIPT_AUTH_BACKEND: 'kv-oauth' }),
    false,
  );
  assertEquals(
    evaluateDatabaseSpaceCondition(spaceContribution!, { NETSCRIPT_AUTH_BACKEND: 'workos' }),
    false,
  );
  assertEquals(
    evaluateDatabaseSpaceCondition(spaceContribution!, { NETSCRIPT_AUTH_BACKEND: 'better-auth' }),
    true,
  );

  assertEquals(createAuthAdapterPlugin('kv-oauth').install.databaseSpaceId, undefined);
  assertEquals(
    createAuthAdapterPlugin('better-auth').install.databaseSpaceId,
    AUTH_DATABASE_SPACE_ID,
  );
});
