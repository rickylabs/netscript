import { assertStringIncludes, assertThrows } from '@std/assert';
import { DEPLOY_GUIDE, documentedDockerfile } from './check-deploy-container.ts';

const guide = await Deno.readTextFile(
  new URL(`../../../docs/site/${DEPLOY_GUIDE}`, import.meta.url),
);

Deno.test('the deploy guide contains one complete Dockerfile', () => {
  const dockerfile = documentedDockerfile(guide);
  assertStringIncludes(dockerfile, 'netscript compile src/main.ts');
  assertStringIncludes(dockerfile, 'ENTRYPOINT ');
  // A service crashes at startup when the grant names variables.
  assertStringIncludes(dockerfile, '--allow-env ');
});

Deno.test('a guide without exactly one Dockerfile fails', () => {
  assertThrows(() => documentedDockerfile('# Deploy\n'), Error, 'found 0');
  assertThrows(() => documentedDockerfile(`${guide}\n${guide}`), Error, 'found 2');
});
