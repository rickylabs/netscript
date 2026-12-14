import { describe, it } from 'jsr:@std/testing@^1/bdd';
import { assertEquals, assertRejects } from 'jsr:@std/assert@^1';

import { resolvePluginPackageSpec } from './plugin-package-resolver.ts';

describe('resolvePluginPackageSpec', () => {
  it('resolves bare aliases to verified NetScript plugin packages', () => {
    const resolved = resolvePluginPackageSpec('workers');

    assertEquals(resolved.source, 'bare-alias');
    assertEquals(resolved.alias, 'workers');
    assertEquals(resolved.packageSpecifier, '@netscript/plugin-workers');
    assertEquals(resolved.jsrSpecifier, 'jsr:@netscript/plugin-workers');
  });

  it('resolves the AI bare alias to the published NetScript AI plugin package', () => {
    const resolved = resolvePluginPackageSpec('ai');

    assertEquals(resolved.source, 'bare-alias');
    assertEquals(resolved.alias, 'ai');
    assertEquals(resolved.packageSpecifier, '@netscript/plugin-ai');
    assertEquals(resolved.jsrSpecifier, 'jsr:@netscript/plugin-ai');
  });

  it('resolves the notifications bare aliases to @netscript/plugin-notifications', () => {
    for (const alias of ['notifications', 'notification'] as const) {
      const resolved = resolvePluginPackageSpec(alias);
      assertEquals(resolved.source, 'bare-alias');
      assertEquals(resolved.alias, alias);
      assertEquals(resolved.packageSpecifier, '@netscript/plugin-notifications');
      assertEquals(resolved.jsrSpecifier, 'jsr:@netscript/plugin-notifications');
    }
  });

  it('passes scoped package names through unchanged', () => {
    const resolved = resolvePluginPackageSpec('@acme/plugin-billing');

    assertEquals(resolved.source, 'scoped-name');
    assertEquals(resolved.scope, 'acme');
    assertEquals(resolved.packageName, 'plugin-billing');
    assertEquals(resolved.packageSpecifier, '@acme/plugin-billing');
    assertEquals(resolved.jsrSpecifier, 'jsr:@acme/plugin-billing');
  });

  it('passes explicit JSR package specs through unchanged', () => {
    const resolved = resolvePluginPackageSpec('jsr:@acme/plugin-billing');

    assertEquals(resolved.source, 'explicit-jsr');
    assertEquals(resolved.scope, 'acme');
    assertEquals(resolved.packageName, 'plugin-billing');
    assertEquals(resolved.packageSpecifier, '@acme/plugin-billing');
    assertEquals(resolved.jsrSpecifier, 'jsr:@acme/plugin-billing');
  });

  for (const prefix of ['jsr:', ''] as const) {
    const spelling = prefix === 'jsr:' ? 'jsr:-prefixed' : 'prefixless';
    it(`preserves an exact version from a ${spelling} package spec`, () => {
      const resolved = resolvePluginPackageSpec(
        `${prefix}@acme/plugin-billing@0.0.6-canary.2`,
      );

      assertEquals(
        'requestedVersion' in resolved ? resolved.requestedVersion : undefined,
        '0.0.6-canary.2',
      );
      assertEquals(resolved.packageSpecifier, '@acme/plugin-billing');
      assertEquals(resolved.jsrSpecifier, 'jsr:@acme/plugin-billing@0.0.6-canary.2');
    });
  }

  it('rejects malformed package specs', async () => {
    await assertRejects(
      () => Promise.resolve().then(() => resolvePluginPackageSpec('not a package')),
      Error,
      'Invalid JSR plugin package spec',
    );
  });
});
