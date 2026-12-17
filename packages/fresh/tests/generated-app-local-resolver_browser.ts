import { generatedApp } from './_fixtures/generated-app.ts';

Deno.test('generated local app resolves and hydrates registered islands in production', async () => {
  await generatedApp('local');
});
