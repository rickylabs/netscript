import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl } from '@std/path';
import { compileJsdocExamples } from './jsdoc-example-compiler.ts';
import {
  analyzeJsdocExamples,
  formatJsdocExampleCensus,
  jsdocExampleRatchetFailures,
} from './jsdoc-example-policy.ts';

const repositoryRoot = dirname(dirname(dirname(dirname(fromFileUrl(import.meta.url)))));

// Original #1766 population: keep each example in the compile-only corpus even
// after its diagnostics disappear. A total coverage floor cannot detect a
// removed example when unrelated packages add examples in the same release.
const signatureExamples = [
  ['packages/contracts/src/application/transform-helpers.ts', 'createTransformer'],
  ['packages/telemetry/src/instrumentation/scheduler.ts', 'traceJobDispatch'],
  ['packages/telemetry/src/orpc/handler-context.ts', 'createTraceContext'],
  ['packages/auth-workos/mod.ts', undefined],
  ['packages/contracts/schemas/filters.ts', undefined],
  ['packages/ai/src/adapters/ollama.adapter.ts', 'OllamaModelProvider'],
  ['packages/aspire/src/application/resolve-env-vars.ts', 'buildOtelEnvVars'],
  ['packages/config/define-config.ts', 'defineConfig'],
  ['packages/config/define-config.ts', 'defineConfigAsync'],
  ['packages/config/loader.ts', 'loadConfig'],
  ['packages/fresh/src/application/route/types.ts', 'InferRoutePatternPath'],
  ['packages/kv/types/kv-store.ts', 'KvStore'],
  [
    'packages/plugin-streams-core/src/application/create-service-stream-producer.ts',
    'createServiceStreamProducer',
  ],
  ['packages/plugin/src/adapter/contract.ts', 'InstallStarterResource'],
  ['packages/plugin/src/adapter/contract.ts', 'InfoSpec'],
  ['packages/plugin/src/adapter/contract.ts', 'PluginResource'],
  ['packages/plugin/src/adapter/item/substitute.ts', 'TokenValues'],
] as const;

Deno.test('published JSDoc corpus retains #1766 signature pins and catches #2239 WorkOS regression', async () => {
  // Full-corpus compilation runs in `deno task docs:jsdoc-examples` (`ci.yml:quality`).
  // Here we verify the full analysis census, all 17 #1766 signature pins, and the
  // single-block #2239 WorkOS positive + negative control without triple-compiling the repo.
  const analysis = await analyzeJsdocExamples(repositoryRoot);
  for (const [sourcePath, symbol] of signatureExamples) {
    const blocks = analysis.blocks.filter((block) =>
      block.owner.sourcePath === sourcePath && block.owner.symbol === symbol &&
      block.exampleOrdinal === 1 && block.fenceOrdinal === 1
    );
    assertEquals(
      blocks.length,
      1,
      `#1766 example missing or duplicated: ${sourcePath} ${symbol ?? 'module'}`,
    );
    assertEquals(blocks[0].exemptionReason, undefined, `#1766 example exempted: ${sourcePath}`);
  }
  const ratchetFailures = jsdocExampleRatchetFailures(analysis.census);
  assertEquals(
    ratchetFailures,
    [],
    `${formatJsdocExampleCensus({ ...analysis.census, failures: 0 }, 'FAIL')}\n${
      JSON.stringify(ratchetFailures)
    }`,
  );

  // Recreate the pre-#2239 user index-signature constraint alongside the live
  // WorkOS block in one isolated compilation: the live block must pass with
  // zero errors while the mutated copy fails with TS2322.
  const workos = analysis.blocks.find((block) =>
    block.owner.sourcePath === 'packages/auth-workos/mod.ts'
  );
  assert(workos);
  const oldSignature = {
    ...workos,
    fenceOrdinal: workos.fenceOrdinal + 100,
    body: `${workos.body}
import type { WorkosSessionClient } from '@netscript/auth-workos';
const oldClient: WorkosSessionClient<{ readonly id: string; readonly [key: string]: unknown }> = workos;`,
  };
  const result = await compileJsdocExamples({
    ...analysis,
    census: {
      ...analysis.census,
      candidates: 2,
      checked: 2,
      unfenced: 0,
      malformed: 0,
    },
    blocks: [workos, oldSignature],
  }, repositoryRoot);
  assertEquals(result.code, 1, result.diagnostics);
  assertEquals(result.enforcedFailureCount, 1, result.diagnostics);
  assertEquals(result.failureCensus.typeError, 1, result.diagnostics);
  assertEquals(result.failureCensus.unboundName, 0);
  assertEquals(result.typeErrorExamples.length, 1);
  assertEquals(result.typeErrorExamples[0].owner.sourcePath, workos.owner.sourcePath);
  assertEquals(result.typeErrorExamples[0].fenceOrdinal, oldSignature.fenceOrdinal);
  assertEquals(result.typeErrorExamples[0].tsCodes, [2322]);
  assert(result.rootLockUnchanged);
});
