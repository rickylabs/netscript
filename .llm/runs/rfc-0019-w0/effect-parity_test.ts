import { parity } from './parity-thresholds.ts';
import { probe } from './fixture.ts';
Deno.test('PG18 native and standalone Effect tenant and rollback parity', async () =>
  await probe('effect/parity.ts'));
Deno.test('PG18 transaction-port-only cancellation and interruption parity', async () =>
  await probe('scoped/parity.ts', [], parity));
