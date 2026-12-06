/**
 * RFC 0016 Probe M7 — NetScript-owned final `CallToolResult` caps via a `server.registerTool`
 * wrapper (`@orpc/mcp@2.0.0-beta.54` + `@modelcontextprotocol/server@2.4.0`, Deno 2.9.8).
 *
 * The `@orpc/mcp` maintainer declined an upstream wire-size seam (middleapi/orpc#2592, closed
 * not planned) and pointed at wrapping `server.registerTool` before `registrar.register(server)`.
 * This probe proves that seam end to end through `createMcpHandler`:
 *
 * 1. The wrapper sees the FINAL `CallToolResult` (after `toCallToolResult`, the text mirror and
 *    nested resource blocks), measures it with ONE `JSON.stringify`, and swaps an oversized result
 *    for a small `isError: true` envelope. Under-cap results pass through unchanged.
 * 2. The `isError` envelope passes the SDK's server-side output validation for a tool that
 *    declares an `outputSchema` (the SDK only validates `structuredContent` on success).
 * 3. `maxResultBytes` is read from the UTF-8 length of `content[0].text`, which is already the
 *    JSON string of the payload, so it costs no extra serialization.
 * 4. Progress caps: the wrapper hands the registrar a `ctx` whose `mcpReq.notify` measures each
 *    `notifications/progress` message (already a string) and throws `ORPCError` on overflow. The
 *    registrar's own `catch` maps that to an `isError` result, and `for await` closes the source
 *    iterator (`return()` runs).
 * 5. Control: oversized output without the wrapper reaches the client untouched (the cap is ours).
 *
 * Usage (standalone, zero workspace edits):
 *   deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
 */

import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { z } from 'npm:zod@4.6.7';
import { ORPCError } from 'npm:@orpc/client@2.0.0-beta.54';
import { os } from 'npm:@orpc/server@2.0.0-beta.54';
import { McpRegistrar } from 'npm:@orpc/mcp@2.0.0-beta.54';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  McpServer,
  PROTOCOL_VERSION_META_KEY,
} from 'npm:@modelcontextprotocol/server@2.4.0';

const utf8 = new TextEncoder();
const byteLength = (s: string): number => utf8.encode(s).byteLength;

interface CapOptions {
  readonly maxResultBytes: number;
  readonly maxWireResultBytes: number;
  readonly maxProgressEventBytes: number;
  readonly maxExchangeProgressBytes: number;
}

interface CapStats {
  stringifyCalls: number;
}

type ToolCallback = (args: unknown, ctx: { mcpReq: { notify: (n: unknown) => Promise<void> } }) => Promise<unknown>;

function errorEnvelope(code: string, message: string) {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code, message }) }] };
}

/** The seam the maintainer pointed at: wrap `server.registerTool` before `registrar.register`. */
function installResultCaps(server: McpServer, caps: CapOptions, stats: CapStats): void {
  const register = server.registerTool.bind(server) as unknown as (
    name: string,
    config: unknown,
    cb: ToolCallback,
  ) => unknown;
  (server as unknown as { registerTool: typeof register }).registerTool = (name, config, cb) =>
    register(name, config, async (args, ctx) => {
      let exchangeProgressBytes = 0;
      const notify = ctx.mcpReq.notify.bind(ctx.mcpReq);
      const guardedCtx = {
        ...ctx,
        mcpReq: {
          ...ctx.mcpReq,
          notify: async (n: unknown) => {
            const message = (n as { params?: { message?: unknown } }).params?.message;
            if (typeof message === 'string') {
              const bytes = byteLength(message);
              exchangeProgressBytes += bytes;
              if (bytes > caps.maxProgressEventBytes) {
                throw new ORPCError('TOOL_PROGRESS_EVENT_TOO_LARGE', { message: 'progress event too large' });
              }
              if (exchangeProgressBytes > caps.maxExchangeProgressBytes) {
                throw new ORPCError('TOOL_PROGRESS_BYTES_EXCEEDED', { message: 'progress budget exceeded' });
              }
            }
            await notify(n);
          },
        },
      };
      const result = (await cb(args, guardedCtx)) as {
        content?: Array<{ type: string; text?: string }>;
        isError?: boolean;
      };
      const mirror = result.content?.[0];
      if (!result.isError && mirror?.type === 'text' && typeof mirror.text === 'string') {
        if (byteLength(mirror.text) > caps.maxResultBytes) {
          return errorEnvelope('TOOL_RESULT_TOO_LARGE', 'result payload exceeds maxResultBytes');
        }
      }
      stats.stringifyCalls++;
      if (byteLength(JSON.stringify(result)) > caps.maxWireResultBytes) {
        return errorEnvelope('TOOL_RESULT_TOO_LARGE', 'result exceeds maxWireResultBytes');
      }
      return result;
    });
}

function modernToolsCall(name: string, args: Record<string, unknown>, meta: Record<string, unknown> = {}): Request {
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
      _meta: {
        [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
        [CLIENT_INFO_META_KEY]: { name: 'probe-m6', version: '1.0.0' },
        [CLIENT_CAPABILITIES_META_KEY]: {},
        ...meta,
      },
    },
  };
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/call',
      'mcp-name': name,
    },
    body: JSON.stringify(body),
  });
}

let iteratorReturned = false;
const router = {
  echo: os
    .input(z.object({ size: z.number().int().min(0) }))
    .output(z.object({ summary: z.string() }))
    .handler(({ input }) => ({ summary: 'a'.repeat(input.size) })),
  ticks: os
    .input(z.object({ chunk: z.number().int().min(1), count: z.number().int().min(1) }))
    .handler(async function* ({ input }) {
      try {
        for (let i = 0; i < input.count; i++) yield { tick: i, pad: 'p'.repeat(input.chunk) };
      } finally {
        iteratorReturned = true;
      }
    }),
};

const CAPS: CapOptions = {
  maxResultBytes: 4_096,
  maxWireResultBytes: 6_144,
  maxProgressEventBytes: 512,
  maxExchangeProgressBytes: 1_024,
};

function makeHandler(withCaps: boolean, stats: CapStats) {
  const registrar = new McpRegistrar(router);
  return createMcpHandler(async () => {
    const server = new McpServer({ name: 'probe-m6', version: '1.0.0' });
    if (withCaps) installResultCaps(server, CAPS, stats);
    await registrar.register(server);
    return server;
  }, { responseMode: 'json' });
}

async function callTool(handler: ReturnType<typeof makeHandler>, req: Request) {
  const res = await handler.fetch(req);
  assertEquals(res.status, 200);
  const body = await res.json();
  return { body, wireBytes: byteLength(JSON.stringify(body)) };
}

Deno.test('Probe M7.1: under-cap results pass through unchanged (one stringify per call)', async () => {
  const stats: CapStats = { stringifyCalls: 0 };
  const handler = makeHandler(true, stats);
  const { body } = await callTool(handler, modernToolsCall('echo', { size: 300 }));
  assertEquals(body.result.isError, undefined);
  assertEquals(body.result.structuredContent, { summary: 'a'.repeat(300) });
  assertEquals(stats.stringifyCalls, 1);
  await handler.close();
});

Deno.test('Probe M7.2: maxResultBytes on the text mirror rejects before any wire stringify', async () => {
  const stats: CapStats = { stringifyCalls: 0 };
  const handler = makeHandler(true, stats);
  const { body } = await callTool(handler, modernToolsCall('echo', { size: 5_000 }));
  assertEquals(body.result.isError, true);
  assertStringIncludes(body.result.content[0].text, 'TOOL_RESULT_TOO_LARGE');
  assertStringIncludes(body.result.content[0].text, 'maxResultBytes');
  assertEquals(stats.stringifyCalls, 0);
  await handler.close();
});

Deno.test('Probe M7.3: maxWireResultBytes catches the mirror + structuredContent expansion; envelope passes SDK output validation', async () => {
  const stats: CapStats = { stringifyCalls: 0 };
  const handler = makeHandler(true, stats);
  // 3_500 B payload: under maxResultBytes (4_096), but text mirror + structuredContent ≈ 7 KiB > 6_144.
  const { body, wireBytes } = await callTool(handler, modernToolsCall('echo', { size: 3_500 }));
  assertEquals(body.result.isError, true);
  assertStringIncludes(body.result.content[0].text, 'maxWireResultBytes');
  assert(!body.result.content[0].text.includes('Output validation error'), 'SDK rejected the isError envelope');
  assert(wireBytes < 512, `envelope should be small, got ${wireBytes} B`);
  assertEquals(stats.stringifyCalls, 1);
  await handler.close();
});

Deno.test('Probe M7.4: progress caps throw inside notify, map to isError, and close the source iterator', async () => {
  const stats: CapStats = { stringifyCalls: 0 };
  const handler = makeHandler(true, stats);

  iteratorReturned = false;
  const perEvent = await callTool(handler, modernToolsCall('ticks', { chunk: 600, count: 3 }, { progressToken: 'pt-1' }));
  assertEquals(perEvent.body.result.isError, true);
  assertStringIncludes(perEvent.body.result.content[0].text, 'TOOL_PROGRESS_EVENT_TOO_LARGE');
  assert(iteratorReturned, 'source iterator was not closed on per-event overflow');

  iteratorReturned = false;
  const cumulative = await callTool(handler, modernToolsCall('ticks', { chunk: 300, count: 10 }, { progressToken: 'pt-2' }));
  assertEquals(cumulative.body.result.isError, true);
  assertStringIncludes(cumulative.body.result.content[0].text, 'TOOL_PROGRESS_BYTES_EXCEEDED');
  assert(iteratorReturned, 'source iterator was not closed on cumulative overflow');
  await handler.close();
});

Deno.test('Probe M7.5: control — without the wrapper the oversized result reaches the client', async () => {
  const stats: CapStats = { stringifyCalls: 0 };
  const handler = makeHandler(false, stats);
  const { body, wireBytes } = await callTool(handler, modernToolsCall('echo', { size: 5_000 }));
  assertEquals(body.result.isError, undefined);
  assert(wireBytes > 10_000, `expected the doubled payload on the wire, got ${wireBytes} B`);
  await handler.close();
});
