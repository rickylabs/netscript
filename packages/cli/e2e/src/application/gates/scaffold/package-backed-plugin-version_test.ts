import { assertEquals, assertRejects } from '@std/assert';
import {
  findUnpublishedFixturePackages,
  isPreDrizzleDatabaseSchemasOnlyFailure,
  PACKAGE_BACKED_DOCTOR_UNPUBLISHED_EXIT_CODE,
  PACKAGE_BACKED_DOCTOR_UNPUBLISHED_MESSAGE,
} from './package-backed-plugin-version.ts';

Deno.test('reports every package missing at the exact pinned version', async () => {
  const requested: string[] = [];
  const fetcher: typeof fetch = (input) => {
    const url = String(input);
    requested.push(url);
    const published = url.includes('/@netscript/config/');
    return Promise.resolve(new Response(null, { status: published ? 200 : 404 }));
  };

  assertEquals(await findUnpublishedFixturePackages('0.0.1597-unpublished', fetcher), [
    '@netscript/plugin-workers',
    '@netscript/plugin-streams',
  ]);
  assertEquals(requested, [
    'https://jsr.io/@netscript/config/0.0.1597-unpublished_meta.json',
    'https://jsr.io/@netscript/plugin-workers/0.0.1597-unpublished_meta.json',
    'https://jsr.io/@netscript/plugin-streams/0.0.1597-unpublished_meta.json',
  ]);
  assertEquals(PACKAGE_BACKED_DOCTOR_UNPUBLISHED_EXIT_CODE, 78);
  assertEquals(
    PACKAGE_BACKED_DOCTOR_UNPUBLISHED_MESSAGE,
    'Package-backed plugin doctor excluded: the pinned NetScript version is not published on JSR or its published manifest predates the current plugin schema.',
  );
});

Deno.test('does not degrade registry failures other than an unpublished 404', async () => {
  await assertRejects(
    () =>
      findUnpublishedFixturePackages(
        '0.0.5',
        () => Promise.resolve(new Response(null, { status: 503 })),
      ),
    Error,
    'JSR availability check failed for @netscript/config@0.0.5: HTTP 503.',
  );
});

Deno.test('pre-Drizzle 0.0.12 exclusion matches only pure databaseSchemas diagnostics on local CLI', () => {
  const pureOutput = [
    'Error: Invalid plugin composition:',
    '- Plugin "@netscript/plugin-workers" declares unknown contribution key "databaseSchemas".',
    '  diagnostics: [object Object]',
  ].join('\n');

  assertEquals(
    isPreDrizzleDatabaseSchemasOnlyFailure({
      cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
      packageVersion: '0.0.12',
      priorFailureCount: 0,
      exitCode: 76,
      output: pureOutput,
    }),
    true,
  );

  // Must NOT suppress when an unrelated diagnostic appears in the same exit 76.
  const mixedOutput = [
    'Error: Invalid plugin composition:',
    '- Plugin "@netscript/plugin-workers" declares unknown contribution key "databaseSchemas".',
    '- Plugin "@netscript/plugin-streams" declares "services" identity "workers-api" but plugin "@netscript/plugin-workers" already owns it.',
  ].join('\n');
  assertEquals(
    isPreDrizzleDatabaseSchemasOnlyFailure({
      cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
      packageVersion: '0.0.12',
      priorFailureCount: 0,
      exitCode: 76,
      output: mixedOutput,
    }),
    false,
  );

  // Must NOT suppress when earlier fixture failures were already collected.
  assertEquals(
    isPreDrizzleDatabaseSchemasOnlyFailure({
      cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
      packageVersion: '0.0.12',
      priorFailureCount: 1,
      exitCode: 76,
      output: pureOutput,
    }),
    false,
  );

  // Must NOT suppress for published JSR CLI runs or newer package versions.
  assertEquals(
    isPreDrizzleDatabaseSchemasOnlyFailure({
      cliEntrypoint: 'jsr:@netscript/cli@0.0.12/cli',
      packageVersion: '0.0.12',
      priorFailureCount: 0,
      exitCode: 76,
      output: pureOutput,
    }),
    false,
  );
  assertEquals(
    isPreDrizzleDatabaseSchemasOnlyFailure({
      cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
      packageVersion: '0.1.0',
      priorFailureCount: 0,
      exitCode: 76,
      output: pureOutput,
    }),
    false,
  );
  assertEquals(
    isPreDrizzleDatabaseSchemasOnlyFailure({
      cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
      packageVersion: '0.0.12',
      priorFailureCount: 0,
      exitCode: 1,
      output: pureOutput,
    }),
    false,
  );
});
