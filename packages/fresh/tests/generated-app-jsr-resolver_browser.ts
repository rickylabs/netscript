import { generatedApp } from './_fixtures/generated-app.ts';

Deno.test('generated JSR app resolves the two packed Fresh packages offline and hydrates', async () => {
  await generatedApp('jsr');
});
