import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';

import type { ValidatedPluginDescriptor } from '../../features/plugins/install/jsr-plugin-validator-port.ts';
import { fetchJsrPackageSchemaFragments } from './verify-jsr-package-integrity.ts';

const textEncoder = new TextEncoder();
const SPACE_PATH = '/database/postgres/space.generated.ts';

Deno.test('fetchJsrPackageSchemaFragments returns checksum-verified Drizzle space content', async () => {
  const bytes = textEncoder.encode('export const space = defineDbSpace("ns_demo", {});');
  const descriptor = descriptorWithFileChecksums({ [SPACE_PATH]: await checksum(bytes) });

  assertEquals(
    await fetchJsrPackageSchemaFragments(descriptor, 'postgres', {
      fetchFile: () => Promise.resolve(bytes),
    }),
    [{
      path: 'database/postgres/space.generated.ts',
      content: 'export const space = defineDbSpace("ns_demo", {});',
    }],
  );
});

Deno.test('fetchJsrPackageSchemaFragments maps turso engine to sqlite dialect space directory', async () => {
  const bytes = textEncoder.encode('export const space = defineDbSpace("ns_demo", {});');
  const sqliteSpacePath = '/database/sqlite/space.generated.ts';
  const descriptor = descriptorWithFileChecksums({ [sqliteSpacePath]: await checksum(bytes) });

  assertEquals(
    await fetchJsrPackageSchemaFragments(descriptor, 'turso', {
      fetchFile: () => Promise.resolve(bytes),
    }),
    [{
      path: 'database/sqlite/space.generated.ts',
      content: 'export const space = defineDbSpace("ns_demo", {});',
    }],
  );
});

Deno.test('fetchJsrPackageSchemaFragments rejects tampered space content', async () => {
  const expectedBytes = textEncoder.encode('export const space = defineDbSpace("ns_demo", {});');
  const descriptor = descriptorWithFileChecksums({ [SPACE_PATH]: await checksum(expectedBytes) });

  const error = await assertRejects(
    () =>
      fetchJsrPackageSchemaFragments(descriptor, 'postgres', {
        fetchFile: () => Promise.resolve(textEncoder.encode('export const space = tampered;')),
      }),
    Error,
    SPACE_PATH,
  );

  assertStringIncludes(error.message, descriptor.package.packageSpecifier);
  assertStringIncludes(error.message, descriptor.versionMetadata.files[SPACE_PATH]);
  assertStringIncludes(error.message, 'actual sha256-');
});

Deno.test('fetchJsrPackageSchemaFragments rejects a space file without a checksum', async () => {
  const error = await assertRejects(
    () =>
      fetchJsrPackageSchemaFragments(
        descriptorWithFileChecksums({ [SPACE_PATH]: '' }),
        'postgres',
        {
          fetchFile: () => Promise.resolve(textEncoder.encode('export const space = {};')),
        },
      ),
    Error,
    SPACE_PATH,
  );

  assertStringIncludes(error.message, 'expected checksum is missing');
});

Deno.test('fetchJsrPackageSchemaFragments verifies schema, dto, and migrations.generated alongside space.generated', async () => {
  const schemaBytes = textEncoder.encode('export const items = {};');
  const migrationsBytes = textEncoder.encode('export const migrations = [];');
  const byUrl: Record<string, Uint8Array> = {
    'https://jsr.io/@example/plugin-schema/1.0.0/database/postgres/schema.ts': schemaBytes,
    'https://jsr.io/@example/plugin-schema/1.0.0/database/postgres/migrations.generated.ts':
      migrationsBytes,
  };
  const descriptor = descriptorWithFileChecksums({
    '/database/postgres/schema.ts': await checksum(schemaBytes),
    '/database/postgres/migrations.generated.ts': await checksum(migrationsBytes),
    '/database/postgres/unrelated.ts': await checksum(textEncoder.encode('ignored')),
  });

  const result = await fetchJsrPackageSchemaFragments(descriptor, 'postgres', {
    fetchFile: (url) => Promise.resolve(byUrl[url]!),
  });
  assertEquals(result, [
    {
      path: 'database/postgres/migrations.generated.ts',
      content: 'export const migrations = [];',
    },
    {
      path: 'database/postgres/schema.ts',
      content: 'export const items = {};',
    },
  ]);

  await assertRejects(
    () =>
      fetchJsrPackageSchemaFragments(descriptor, 'postgres', {
        fetchFile: () => Promise.resolve(textEncoder.encode('tampered')),
      }),
    Error,
    'actual sha256-',
  );
});

function descriptorWithFileChecksums(
  files: Readonly<Record<string, string>>,
): ValidatedPluginDescriptor {
  return {
    package: {
      requestedSpec: '@example/plugin-schema',
      source: 'scoped-name',
      scope: 'example',
      packageName: 'plugin-schema',
      packageSpecifier: '@example/plugin-schema',
      jsrSpecifier: 'jsr:@example/plugin-schema',
    },
    version: '1.0.0',
    manifest: {
      schemaVersion: 1,
      name: '@example/plugin-schema',
      version: '1.0.0',
      displayName: 'Schema Plugin',
      description: 'Schema fixture.',
      peerDependencies: {},
      capabilities: {
        hasDatabaseMigrations: true,
        hasRoutes: false,
        hasBackgroundWorkers: false,
      },
      scaffolder: {
        export: './scaffold',
        requiredPermissions: { net: [], read: [], write: [] },
      },
    },
    packageMetadata: { latest: '1.0.0', isYanked: false },
    versionMetadata: {
      exports: { './scaffold': './scaffold.ts' },
      files,
    },
    details: {},
  };
}

async function checksum(bytes: Uint8Array): Promise<string> {
  const input = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(input).set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return `sha256-${
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }`;
}
