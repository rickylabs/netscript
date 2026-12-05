import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';
import { describe, it } from 'jsr:@std/testing@^1/bdd';

import { createGeneratePluginRegistriesCommand } from './generate-plugin-registries-command.ts';
import { MemoryFileSystemAdapter } from '../../../../kernel/adapters/scaffold/memory-fs.ts';
import { ConfigError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import { FrontendHandshakeGenerationError } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';

describe('generate plugin registries command', () => {
  it('runs the authoritative generator for the resolved project root', async () => {
    const calls: Array<{ dryRun: boolean; projectRoot: string }> = [];
    const output: string[] = [];
    const command = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: (root) => Promise.resolve(root),
      walker: { walk: () => Promise.resolve([]) },
      extractor: { extract: () => Promise.resolve([]) },
      emitter: { emit: () => Promise.resolve([]) },
      fs: new MemoryFileSystemAdapter(),
      generate: (input) => {
        calls.push(input);
        return Promise.resolve([
          {
            path: '.netscript/generated/plugin-example/registry.ts',
            plugin: 'example',
            registrableItems: 2,
          },
        ]);
      },
      print: (message) => output.push(message),
    });

    await command.parse(['--project-root', '/workspace/app', '--verbose']);

    assertEquals(calls, [{ dryRun: false, projectRoot: '/workspace/app' }]);
    assertEquals(output, [
      'Plugin registry generation complete: 1 written.',
      '.netscript/generated/plugin-example/registry.ts',
    ]);
  });

  it('validates frontend pointers before generating registries and reports the cache', async () => {
    const order: string[] = [];
    const output: string[] = [];
    const command = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: (root) => Promise.resolve(root),
      walker: { walk: () => Promise.resolve([]) },
      extractor: { extract: () => Promise.resolve([]) },
      emitter: { emit: () => Promise.resolve([]) },
      fs: new MemoryFileSystemAdapter(),
      generateFrontendHandshakes: (input) => {
        order.push(`frontend:${input.dryRun}`);
        return Promise.resolve({
          path: '.netscript/generated/frontend.handshake.json',
          plugins: ['@acme/plugin-crons'],
          outcome: 'written',
        });
      },
      generate: () => {
        order.push('registries');
        return Promise.resolve([]);
      },
      print: (message) => output.push(message),
    });

    await command.parse(['--project-root', '/workspace/app']);

    assertEquals(order, ['frontend:false', 'registries']);
    assertEquals(output, [
      'Plugin registry generation complete: 0 written.',
      'Frontend handshake cache written: 1 plugin(s) (.netscript/generated/frontend.handshake.json).',
    ]);
  });

  it('fails generate plugins on an invalid frontend pointer without generating registries', async () => {
    let generated = false;
    const command = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: (root) => Promise.resolve(root),
      walker: { walk: () => Promise.resolve([]) },
      extractor: { extract: () => Promise.resolve([]) },
      emitter: { emit: () => Promise.resolve([]) },
      fs: new MemoryFileSystemAdapter(),
      generateFrontendHandshakes: () =>
        Promise.reject(
          new FrontendHandshakeGenerationError([
            'Plugin "@acme/plugin-bad" declares an invalid frontend pointer. frontend.export: bad',
          ]),
        ),
      generate: () => {
        generated = true;
        return Promise.resolve([]);
      },
      print: () => {},
    });

    const error = await assertRejects(
      () => command.parse(['--project-root', '/workspace/app']),
      ConfigError,
    );
    assertStringIncludes(error.message, '@acme/plugin-bad');
    assertEquals(generated, false);
  });

  it('prints nothing about frontend handshakes when no plugin declares a pointer', async () => {
    const output: string[] = [];
    const command = createGeneratePluginRegistriesCommand({
      resolveProjectRoot: (root) => Promise.resolve(root),
      walker: { walk: () => Promise.resolve([]) },
      extractor: { extract: () => Promise.resolve([]) },
      emitter: { emit: () => Promise.resolve([]) },
      fs: new MemoryFileSystemAdapter(),
      generateFrontendHandshakes: () =>
        Promise.resolve({
          path: '.netscript/generated/frontend.handshake.json',
          plugins: [],
          outcome: 'absent',
        }),
      generate: () => Promise.resolve([]),
      print: (message) => output.push(message),
    });

    await command.parse(['--project-root', '/workspace/app', '--dry-run']);

    assertEquals(output, ['Plugin registry generation complete: 0 would write.']);
  });
});
