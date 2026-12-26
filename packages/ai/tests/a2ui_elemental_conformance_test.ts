/** Runs the pinned upstream A2UI Elemental conformance cases. NetScript declines none of them. */

import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import type { AgentToRendererMessage } from '../src/a2ui/mod.ts';
import {
  A2uiElementalError,
  compileElemental,
  decompileToElemental,
} from '../src/a2ui/elemental/mod.ts';
import {
  ELEMENTAL_COMPILE_CASES,
  ELEMENTAL_DECOMPILE_CASES,
  loadConformanceCatalog,
} from './fixtures/a2ui-conformance/load.ts';

for (const { name, input, expect, expect_error, catalogs } of ELEMENTAL_COMPILE_CASES) {
  Deno.test(name.replace(/^test_/, 'conformance: '), () => {
    const active = catalogs.map(loadConformanceCatalog);
    if (expect_error) {
      const error = assertThrows(() => compileElemental(input, active), A2uiElementalError);
      const category = expect_error.category === 'ParseError' ? 'parse' : 'validation';
      assertEquals(error.category, category, error.message);
      return;
    }
    assert(expect);
    assertEquals(compileElemental(input, active), expect as readonly AgentToRendererMessage[]);
  });
}

for (const { name, messages, catalogs, ...expected } of ELEMENTAL_DECOMPILE_CASES) {
  Deno.test(name.replace(/^test_/, 'conformance: '), () => {
    const active = catalogs.map(loadConformanceCatalog);
    const source = decompileToElemental(messages, active);
    for (const part of expected.expect_contains ?? []) assertStringIncludes(source, part);
    assert(expected.expect_round_trip);
    assertEquals(compileElemental(source, active), messages);
  });
}
