import { freshFixture } from '../../_fixtures/vite-runtime.ts';

const config: ReturnType<typeof freshFixture> = freshFixture(import.meta.url, [
  './app.tsx',
  './boundary.tsx',
]);

export default config;
