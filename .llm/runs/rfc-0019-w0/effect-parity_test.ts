import { parity } from './parity-thresholds.ts';
import { inFixture, probe } from './fixture.ts';
import { checked } from './evidence.ts';

// A fresh CI worker has no private fixture cache. Resolve the same frozen
// graph before the two cached-only PG probes, including when either runs alone.
let cached: Promise<void> | undefined;
function prepare(): Promise<void> {
  return cached ??= inFixture((cwd) => {
    checked(Deno.execPath(), [
      'cache',
      '--config',
      'deno.json',
      '--frozen',
      '--node-modules-dir=none',
      'effect/parity.ts',
      'scoped/parity.ts',
    ], cwd);
  });
}

Deno.test('PG18 native and standalone Effect tenant and rollback parity', async () => {
  await prepare();
  await probe('effect/parity.ts');
});
Deno.test('PG18 transaction-port-only cancellation and interruption parity', async () => {
  await prepare();
  await probe('scoped/parity.ts', [], parity);
});
