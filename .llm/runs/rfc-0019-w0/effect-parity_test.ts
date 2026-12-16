import { probe } from './fixture.ts';
Deno.test('PG18 native and standalone Effect tenant and rollback parity', async () =>
  await probe('effect/parity.ts'));
