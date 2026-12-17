import { generatedApp } from './_fixtures/generated-app.ts';

Deno.test('generated JSR app hydrates both packed Fresh packages offline in dev and production', async () => {
  await generatedApp('jsr');
});
