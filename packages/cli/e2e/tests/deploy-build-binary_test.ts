import { standalone } from './fixtures/standalone.ts';

Deno.test('generated acme web with orders serves outside the workspace (binary)', async () => {
  await standalone('binary');
});
