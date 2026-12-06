import { assert, assertEquals, assertFalse } from '@std/assert';
import { MCP_ATTRS, type McpAttrKey } from '../src/orpc/mcp-mod.ts';

const FORBIDDEN_RUNTIME_IMPORTS =
  /(?:@orpc\/mcp|@orpc\/server|@orpc\/openapi|@modelcontextprotocol\/|^node:)/;

function extractStaticSpecifiers(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const specifiers: string[] = [];
  for (const match of code.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)) {
    if (match[1] !== undefined) specifiers.push(match[1]);
  }
  for (const match of code.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) {
    if (match[1] !== undefined) specifiers.push(match[1]);
  }
  return specifiers;
}

Deno.test('MCP_ATTRS: exposes canonical OTel GenAI, MCP, and keys-only NetScript attribute names', () => {
  assertEquals(MCP_ATTRS, {
    METHOD_NAME: 'mcp.method.name',
    PROTOCOL_VERSION: 'mcp.protocol.version',
    SESSION_ID: 'mcp.session.id',
    GEN_AI_OPERATION_NAME: 'gen_ai.operation.name',
    GEN_AI_TOOL_NAME: 'gen_ai.tool.name',
    RPC_METHOD: 'rpc.method',
    RPC_TRANSPORT: 'netscript.rpc.transport',
    ARG_KEYS: 'netscript.mcp.arg_keys',
  });

  const keys: readonly McpAttrKey[] = Object.values(MCP_ATTRS);
  assertEquals(new Set(keys).size, keys.length, 'attribute keys must be unique');
});

Deno.test('MCP_ATTRS: excludes raw tool argument and result payload attribute keys', () => {
  const values: readonly string[] = Object.values(MCP_ATTRS);
  assertFalse(values.includes('gen_ai.tool.call.arguments'));
  assertFalse(values.includes('gen_ai.tool.call.result'));
});

Deno.test('telemetry/mcp: source modules contain zero MCP server or oRPC runtime imports', async () => {
  const moduleUrls = [
    new URL('../src/orpc/mcp-mod.ts', import.meta.url),
    new URL('../src/orpc/mcp-attributes.ts', import.meta.url),
  ];

  for (const fileUrl of moduleUrls) {
    const source = await Deno.readTextFile(fileUrl);
    const specifiers = extractStaticSpecifiers(source);
    const forbidden = specifiers.filter((s) => FORBIDDEN_RUNTIME_IMPORTS.test(s));
    assertEquals(
      forbidden,
      [],
      `${fileUrl.pathname} must not import MCP/server runtime packages`,
    );
  }

  // Negative control: server imports are detected by the same specifier check.
  const synthetic = extractStaticSpecifiers(
    `import { McpRegistrar } from '@orpc/mcp';\nimport { McpServer } from '@modelcontextprotocol/server';`,
  );
  assert(
    synthetic.every((s) => FORBIDDEN_RUNTIME_IMPORTS.test(s)),
    'expected forbidden runtime import matcher to reject @orpc/mcp and @modelcontextprotocol/server',
  );
});
