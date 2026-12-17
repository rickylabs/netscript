import { standalone } from './fixtures/standalone.ts';

Deno.test('generated acme web with orders serves outside the workspace (node)', async () => {
  await standalone('node');
});

Deno.test('no Aspire still defaults to split, runtime service discovery overrides build-time URLs', async () => {
  await standalone('node', true);
});
