import { freshFixture } from '../../_fixtures/vite-runtime.ts';

const config: ReturnType<typeof freshFixture> = freshFixture(import.meta.url, ['./app.tsx']);

export default config;
