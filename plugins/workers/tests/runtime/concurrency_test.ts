import { assertEquals, assertThrows } from 'jsr:@std/assert@^1';
import { createContributionContextFixture, MemoryAspireBuilder } from '@netscript/aspire/public';
import { workersAdapterPlugin } from '../../src/adapter/plugin.ts';
import { WorkersAspireContribution } from '../../src/aspire/mod.ts';
import { resolveWorkersConcurrency } from '../../src/runtime/concurrency.ts';
import scaffoldMetadata from '../../scaffold.plugin.json' with { type: 'json' };

function envOf(values: Record<string, string>): (name: string) => string | undefined {
  return (name) => values[name];
}

/** Every concurrency name and default the plugin publishes, read from its real metadata. */
function emittedConcurrencyMetadata() {
  const builder = new MemoryAspireBuilder();
  const ctx = createContributionContextFixture({ projectRoot: '/workspace/app' });
  const contribution = new WorkersAspireContribution();
  contribution.contribute(builder, ctx);
  const background = builder.resources.find((resource) => resource.kind === 'deno-background');
  const aspireName = (background?.metadata?.spec as { concurrencyEnvVar?: string } | undefined)
    ?.concurrencyEnvVar;
  const declaredEnv = contribution.declareEnv(ctx);
  const configParams = workersAdapterPlugin.install?.configParams ?? [];
  const provider = scaffoldMetadata.provider;

  return {
    names: {
      aspireBackground: aspireName,
      aspireDeclaredEnv: Object.keys(declaredEnv).find((key) => key.endsWith('_CONCURRENCY')),
      adapterConfigParam: configParams.find((key) => key.endsWith('_CONCURRENCY')),
      scaffoldProvider: provider.concurrencyEnvVar,
    },
    defaults: {
      aspireDeclaredEnv: aspireName === undefined ? undefined : declaredEnv[aspireName],
      scaffoldProvider: String(provider.defaultConcurrency),
    },
  };
}

Deno.test('workers metadata emits one concurrency name and the runtime reads it', () => {
  const { names, defaults } = emittedConcurrencyMetadata();
  const emitted = names.scaffoldProvider;

  assertEquals(names, {
    aspireBackground: emitted,
    aspireDeclaredEnv: emitted,
    adapterConfigParam: emitted,
    scaffoldProvider: emitted,
  });
  assertEquals(defaults.aspireDeclaredEnv, defaults.scaffoldProvider);

  // The runtime must honour exactly the emitted name.
  const concurrency = resolveWorkersConcurrency({
    readEnv: envOf({ [emitted]: defaults.scaffoldProvider }),
  });
  assertEquals(concurrency, Number(defaults.scaffoldProvider));
});

Deno.test('resolveWorkersConcurrency defaults to 1 when WORKERS_CONCURRENCY is unset or blank', () => {
  assertEquals(resolveWorkersConcurrency({ readEnv: envOf({}) }), 1);
  assertEquals(resolveWorkersConcurrency({ readEnv: envOf({ WORKERS_CONCURRENCY: '  ' }) }), 1);
  assertEquals(resolveWorkersConcurrency({ readEnv: envOf({ WORKER_CONCURRENCY: '3' }) }), 1);
});

Deno.test('resolveWorkersConcurrency rejects a value that is not a positive integer', () => {
  for (const raw of ['0', '-1', '2.5', 'two']) {
    assertThrows(
      () => resolveWorkersConcurrency({ readEnv: envOf({ WORKERS_CONCURRENCY: raw }) }),
      Error,
      'WORKERS_CONCURRENCY must be a positive integer',
    );
  }
});
