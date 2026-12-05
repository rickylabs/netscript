import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@^1';
import { describe, it } from 'jsr:@std/testing@^1/bdd';

import { createGeneratePluginRegistriesCommand } from './generate-plugin-registries-command.ts';
import { MemoryFileSystemAdapter } from '../../../../kernel/adapters/scaffold/memory-fs.ts';
import { ConfigError, IoError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import { FrontendHandshakeCacheUnsafeError } from '../../../../kernel/application/plugin/frontend-handshake.ts';
import {
  FrontendHandshakeGenerationError,
  type FrontendHandshakeGenerationResult,
  type PreparedFrontendHandshakes,
} from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';

const BASE = {
  resolveProjectRoot: (root?: string) => Promise.resolve(root),
  walker: { walk: () => Promise.resolve([]) },
  extractor: { extract: () => Promise.resolve([]) },
  emitter: { emit: () => Promise.resolve([]) },
  fs: new MemoryFileSystemAdapter(),
};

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

  it('prepares frontend handshakes, generates registries, then commits the cache', async () => {
    const order: string[] = [];
    const output: string[] = [];
    const command = createGeneratePluginRegistriesCommand({
      ...BASE,
      prepareFrontendHandshakes: () => {
        order.push('prepare');
        return Promise.resolve(prepared(order, {
          excluded: [{
            installationId: 'crons',
            packageName: '@acme/plugin-crons',
            message: 'devtools envelope 1: bad',
          }],
        }));
      },
      generate: () => {
        order.push('registries');
        return Promise.resolve([]);
      },
      print: (message) => output.push(message),
    });

    await command.parse(['--project-root', '/workspace/app']);

    assertEquals(order, ['prepare', 'registries', 'commit:false']);
    assertEquals(output, [
      'Plugin registry generation complete: 0 written.',
      'Frontend envelope excluded for installation "crons" (@acme/plugin-crons): ' +
      'devtools envelope 1: bad',
      'Frontend handshake cache written: 1 installation(s) ' +
      '(.netscript/generated/frontend.handshake.json).',
    ]);
  });

  it('does not publish the frontend cache when registry generation fails', async () => {
    const order: string[] = [];
    const command = createGeneratePluginRegistriesCommand({
      ...BASE,
      prepareFrontendHandshakes: () => Promise.resolve(prepared(order)),
      generate: () => Promise.reject(new Error('registry emit failed')),
      print: () => {},
    });

    await assertRejects(
      () => command.parse(['--project-root', '/workspace/app']),
      Error,
      'registry emit failed',
    );
    assertEquals(order, []);
  });

  it('fails generate plugins on an invalid frontend pointer without generating registries', async () => {
    let generated = false;
    const command = createGeneratePluginRegistriesCommand({
      ...BASE,
      prepareFrontendHandshakes: () =>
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

  it('reports an unsafe cache path as an I/O error', async () => {
    const command = createGeneratePluginRegistriesCommand({
      ...BASE,
      prepareFrontendHandshakes: () =>
        Promise.resolve({
          plugins: ['@acme/plugin-crons'],
          excluded: [],
          commit: () =>
            Promise.reject(
              new FrontendHandshakeCacheUnsafeError(
                '.netscript/generated/frontend.handshake.json',
                '.netscript passes through a filesystem link',
              ),
            ),
        }),
      generate: () => Promise.resolve([]),
      print: () => {},
    });

    const error = await assertRejects(
      () => command.parse(['--project-root', '/workspace/app']),
      IoError,
    );
    assertStringIncludes(error.message, 'filesystem link');
  });

  it('commits in dry-run mode and prints nothing when no plugin declares a pointer', async () => {
    const order: string[] = [];
    const output: string[] = [];
    const command = createGeneratePluginRegistriesCommand({
      ...BASE,
      prepareFrontendHandshakes: () =>
        Promise.resolve(prepared(order, { plugins: [], outcome: 'absent' })),
      generate: () => Promise.resolve([]),
      print: (message) => output.push(message),
    });

    await command.parse(['--project-root', '/workspace/app', '--dry-run']);

    assertEquals(order, ['commit:true']);
    assertEquals(output, ['Plugin registry generation complete: 0 would write.']);
  });
});

function prepared(
  order: string[],
  overrides: {
    readonly plugins?: readonly string[];
    readonly excluded?: PreparedFrontendHandshakes['excluded'];
    readonly outcome?: FrontendHandshakeGenerationResult['outcome'];
  } = {},
): PreparedFrontendHandshakes {
  const plugins = overrides.plugins ?? ['@acme/plugin-crons'];
  return {
    plugins,
    excluded: overrides.excluded ?? [],
    commit: (dryRun) => {
      order.push(`commit:${dryRun}`);
      return Promise.resolve({
        path: '.netscript/generated/frontend.handshake.json',
        plugins,
        outcome: overrides.outcome ?? 'written',
      });
    },
  };
}
