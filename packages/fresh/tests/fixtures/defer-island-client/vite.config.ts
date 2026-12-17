import { freshFixture } from '../../_fixtures/vite-runtime.ts';

const config: ReturnType<typeof freshFixture> = freshFixture(import.meta.url, [
  '@netscript/fresh/defer/island',
]);

export default config;
