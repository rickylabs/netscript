import { executableTemp, probe } from './fixture.ts';
import { checkIntegration } from './graph.ts';

// The browser build uses the selected workspace's runtime, Vite and root lock.
executableTemp();
checkIntegration('HEAD');
await probe('dto-browser/build.ts', [
  Deno.realPathSync('packages/fresh-runtime'),
  Deno.realPathSync('.llm/runs/rfc-0019-w0/build-island.ts'),
]);
