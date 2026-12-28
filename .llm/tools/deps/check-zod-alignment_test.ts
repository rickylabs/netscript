import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { analyzeZodAlignment, type ZodAlignmentInput } from './check-zod-alignment.ts';

const aligned: ZodAlignmentInput = {
  catalogZod: '^4.6.7',
  memberImports: [{ path: 'packages/example/deno.json', specifier: 'catalog:' }],
  lockText: JSON.stringify({
    jsr: {
      '@olli/kvdex@4.0.0': { dependencies: ['npm:zod@^4.6.5'] },
    },
    npm: {
      '@ag-ui/core@1.0.0_zod@4.6.7': { dependencies: ['zod'] },
      '@anthropic-ai/sdk@0.97.1_zod@4.6.7': { dependencies: ['zod'] },
      '@modelcontextprotocol/client@2.6.0': { dependencies: ['zod'] },
      '@modelcontextprotocol/core@2.6.0': { dependencies: ['zod'] },
      '@modelcontextprotocol/ext-apps@2.2.0_zod@4.6.7': { dependencies: ['zod'] },
      '@modelcontextprotocol/server@2.6.0': { dependencies: ['zod'] },
      'openai@6.45.0_zod@4.6.7': { dependencies: ['zod'] },
      'zod@4.6.7': {},
    },
  }),
  orpcImports: [{ path: 'packages/example/mod.ts', specifier: '@orpc/zod' }],
};

Deno.test('zod alignment accepts a single npm Zod 4 instance with zero v3 parents', () => {
  assertEquals(analyzeZodAlignment(aligned), {
    findings: [],
    resolvedInstances: ['zod@4.6.7'],
  });
});

Deno.test('zod alignment rejects any v3 lock instance', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    lockText: JSON.stringify({
      jsr: {
        '@olli/kvdex@3.6.7': { dependencies: ['npm:zod@^3.24.0'] },
      },
      npm: {
        '@ag-ui/core@1.0.0_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        '@anthropic-ai/sdk@0.97.1_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/client@2.6.0': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/core@2.6.0': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/ext-apps@2.2.0_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/server@2.6.0': { dependencies: ['zod@4.6.7'] },
        'openai@6.45.0_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        'zod@3.25.76': {},
        'zod@4.6.7': {},
      },
    }),
  });
  assertEquals(report.findings[0]?.code, 'LOCK_INSTANCE');
  assertStringIncludes(report.findings[0]?.message ?? '', '@olli/kvdex@3.6.7');
});

Deno.test('zod alignment rejects a second Zod 4 lock instance', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    lockText: JSON.stringify({
      npm: {
        '@ag-ui/core@1.0.0_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        '@anthropic-ai/sdk@0.97.1_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/client@2.6.0': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/core@2.6.0': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/ext-apps@2.2.0_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        '@modelcontextprotocol/server@2.6.0': { dependencies: ['zod@4.6.7'] },
        'openai@6.45.0_zod@4.6.7': { dependencies: ['zod@4.6.7'] },
        'zod@4.4.3': {},
        'zod@4.6.7': {},
      },
    }),
  });
  assertEquals(report.findings.map((finding) => finding.code), ['LOCK_INSTANCE']);
  assertStringIncludes(report.findings[0]?.message ?? '', 'zod@4.4.3, zod@4.6.7');
});

Deno.test('zod alignment rejects a transitive jsr:@zod/zod lock instance', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    lockText: JSON.stringify({
      jsr: {
        '@olli/kvdex@4.0.0': { dependencies: ['npm:zod@^4.6.5'] },
        '@zod/zod@4.1.0': {},
      },
      npm: {
        '@ag-ui/core@1.0.0_zod@4.6.7': { dependencies: ['zod'] },
        '@anthropic-ai/sdk@0.97.1_zod@4.6.7': { dependencies: ['zod'] },
        '@modelcontextprotocol/client@2.6.0': { dependencies: ['zod'] },
        '@modelcontextprotocol/core@2.6.0': { dependencies: ['zod'] },
        '@modelcontextprotocol/ext-apps@2.2.0_zod@4.6.7': { dependencies: ['zod'] },
        '@modelcontextprotocol/server@2.6.0': { dependencies: ['zod'] },
        'openai@6.45.0_zod@4.6.7': { dependencies: ['zod'] },
        'zod@4.6.7': {},
      },
    }),
  });
  assertEquals(report.findings.some((finding) => finding.code === 'LOCK_INSTANCE'), true);
  assertStringIncludes(report.findings[0]?.message ?? '', 'jsr:@zod/zod@4.1.0');
});

Deno.test('zod alignment rejects JSR and inline member specifiers', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    memberImports: [{
      path: 'packages/example/deno.json',
      specifier: 'jsr:@zod/zod@4.4.3',
    }],
  });
  assertEquals(report.findings.map((finding) => finding.code), ['MEMBER_SPECIFIER']);
});

Deno.test('zod alignment rejects source that emits a JSR Zod manifest', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    legacyJsrUses: ['packages/cli/src/template.ts'],
  });
  assertEquals(report.findings[0]?.code, 'MEMBER_SPECIFIER');
});

Deno.test('zod alignment rejects an AI or MCP package resolving through v3', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    lockText: aligned.lockText.replace(
      '"@modelcontextprotocol/server@2.6.0":{"dependencies":["zod"]}',
      '"@modelcontextprotocol/server@2.6.0":{"dependencies":["zod@3.25.76"]}',
    ),
  });
  assertEquals(report.findings.some((finding) => finding.code === 'PEER_CLUSTER'), true);
});

Deno.test('zod alignment does not accept bare zod edges when multiple Zod instances exist', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    lockText: aligned.lockText.replace('"zod@4.6.7":{}', '"zod@3.25.76":{},"zod@4.6.7":{}'),
  });
  assertEquals(report.findings.some((finding) => finding.code === 'LOCK_INSTANCE'), true);
  assertEquals(report.findings.some((finding) => finding.code === 'PEER_CLUSTER'), true);
});

Deno.test('zod alignment rejects the removed oRPC v1 Zod subpath', () => {
  const report = analyzeZodAlignment({
    ...aligned,
    orpcImports: [{ path: 'packages/example/mod.ts', specifier: '@orpc/zod/zod4' }],
  });
  assertEquals(report.findings[0]?.code, 'ORPC_SURFACE');
});
