/**
 * @module scaffold-workspace-packages_test
 *
 * Inventory tests for the packages a local-source scaffold copies and a JSR scaffold exempts from
 * the minimum dependency age window.
 */

import { assert, assertEquals } from 'jsr:@std/assert@^1';
import { generateDenoJson } from '../../templates/workspace/deno-json.ts';
import {
  SCAFFOLD_JSR_RELEASE_PACKAGES,
  SCAFFOLD_WORKSPACE_PACKAGES,
} from './scaffold-workspace-packages.ts';

const PACKAGES_ROOT = new URL('../../../../../', import.meta.url);

/** `@netscript/*` packages one workspace package imports through a `jsr:` specifier. */
async function netscriptImports(name: string): Promise<string[]> {
  const config = JSON.parse(await Deno.readTextFile(new URL(`${name}/deno.json`, PACKAGES_ROOT)));
  return Object.values<string>(config.imports ?? {}).flatMap((specifier) =>
    specifier.match(/^jsr:@netscript\/([a-z0-9-]+)@/)?.[1] ?? []
  );
}

Deno.test('local-source scaffold inventory is closed over @netscript package imports', async () => {
  const copied = new Set<string>(SCAFFOLD_WORKSPACE_PACKAGES);
  const missing: string[] = [];
  for (const name of SCAFFOLD_WORKSPACE_PACKAGES) {
    for (const dependency of await netscriptImports(name)) {
      // A copied package that imports an uncopied one resolves it from JSR instead of the checkout.
      if (!copied.has(dependency)) missing.push(`${name} -> ${dependency}`);
    }
  }
  assertEquals(missing, []);
});

Deno.test('fresh-ui theme bytes are copied locally and exempt from the JSR age window', async () => {
  assert(
    (await netscriptImports('fresh-ui')).includes('fresh-ui-themes'),
    'fresh-ui must keep importing its theme package for this inventory entry to matter',
  );
  assert((SCAFFOLD_WORKSPACE_PACKAGES as readonly string[]).includes('fresh-ui-themes'));
  assert(SCAFFOLD_JSR_RELEASE_PACKAGES.includes('fresh-ui-themes'));

  const jsr = JSON.parse(generateDenoJson({
    name: 'test-project',
    appName: 'dashboard',
    workspaceMembers: ['contracts'],
    importMode: 'jsr',
  }));
  assert(
    (jsr.minimumDependencyAge.exclude as string[]).includes('jsr:@netscript/fresh-ui-themes'),
    'A same-day fresh-ui release must not wait a day for its theme package',
  );
});
