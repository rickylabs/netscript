import { assertEquals } from '@std/assert';
import * as frontend from '../mod.ts';
import { NETSCRIPT_CONTRIBUTION_BUILDERS } from '../src/discovery.ts';

/** The CLI extractor's notion of a first-party contribution factory. */
const CONTRIBUTION_FACTORY = /^define(?!.*(?:Config|Handler)$)[A-Z][\w$]*$/;

Deno.test('discovery: every exported factory is declared, and none has an extractor axis', () => {
  const factories = Object.keys(frontend).filter((name) => CONTRIBUTION_FACTORY.test(name)).sort();
  assertEquals(
    NETSCRIPT_CONTRIBUTION_BUILDERS.map((builder) => builder.callee).sort(),
    factories,
  );
  for (const builder of NETSCRIPT_CONTRIBUTION_BUILDERS) {
    assertEquals(builder.axis, null, builder.callee);
    assertEquals(Object.isFrozen(builder), true);
  }
  assertEquals(Object.isFrozen(NETSCRIPT_CONTRIBUTION_BUILDERS), true);
});
