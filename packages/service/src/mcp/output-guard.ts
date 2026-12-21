import type { NetScriptMcpMeta } from '@netscript/contracts/mcp';
import { ORPCError } from '@orpc/server';
import { isAsyncIteratorObject, runWithSignal, TimeoutError } from '@orpc/shared';
import { MCP_DEFAULTS, MCP_ERROR_CODES as codes, type ServiceMcpOptions } from './types.ts';

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).byteLength;
const budgets = [
  'maxResultBytes',
  'maxWireResultBytes',
  'maxProgressEventBytes',
  'maxExchangeProgressBytes',
  'maxProgressEvents',
  'maxBinaryBytes',
  'maxTraversalDepth',
  'timeoutMs',
  'streamingTimeoutMs',
] as const;
type Limits = Required<Pick<ServiceMcpOptions, typeof budgets[number] | 'allowBinaryResults'>>;

/** Resolve all limits before registering the first tool. */
export function resolveLimits(options: ServiceMcpOptions): Limits {
  for (const key of budgets) {
    const value = options[key] ?? MCP_DEFAULTS[key];
    if (
      !Number.isSafeInteger(value) || value < 1 || (key.endsWith('Ms') && value > 2_147_483_647)
    ) throw new RangeError('Invalid MCP limit ' + key);
  }
  if (options.allowBinaryResults !== undefined && typeof options.allowBinaryResults !== 'boolean') {
    throw new TypeError('Expected a boolean for allowBinaryResults');
  }
  const limits = { ...MCP_DEFAULTS };
  for (const key of budgets) {
    if (options[key] !== undefined) Object.assign(limits, { [key]: options[key] });
  }
  return { ...limits, allowBinaryResults: options.allowBinaryResults ?? false };
}

async function readStream(
  stream: ReadableStream,
  limits: Limits,
  signal?: AbortSignal,
): Promise<Blob> {
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    if (!limits.allowBinaryResults) throw new ORPCError(codes.TOOL_BINARY_RESULT_DISABLED);
    while (true) {
      const step = await runWithSignal(signal, () => reader.read());
      if (step.done) return new Blob(chunks, { type: 'application/octet-stream' });
      if (!(step.value instanceof Uint8Array)) throw new ORPCError('INTERNAL_SERVER_ERROR');
      total += step.value.byteLength;
      if (total > limits.maxBinaryBytes) throw new ORPCError(codes.TOOL_BINARY_RESULT_TOO_LARGE);
      if (step.value.length) chunks.push(new Uint8Array(step.value));
    }
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function inspect(value: unknown, limits: Limits) {
  const ancestors = new WeakSet<object>();
  let total = 0;
  function visit(node: unknown, depth: number) {
    if (!node || typeof node !== 'object') return;
    if (node instanceof Blob) {
      if (!limits.allowBinaryResults) throw new ORPCError(codes.TOOL_BINARY_RESULT_DISABLED);
      total += node.size;
      if (total > limits.maxBinaryBytes) throw new ORPCError(codes.TOOL_BINARY_RESULT_TOO_LARGE);
      return;
    }
    if (node instanceof ReadableStream) {
      void node.cancel().catch(() => {});
      throw new ORPCError(codes.TOOL_BINARY_RESULT_DISABLED);
    }
    if (depth >= limits.maxTraversalDepth || ancestors.has(node)) {
      throw new ORPCError('INTERNAL_SERVER_ERROR');
    }
    ancestors.add(node);
    if (node instanceof Set || node instanceof Map) {
      for (const item of node) visit(item, depth + 1);
    } else {
      for (const item of Object.values(node)) visit(item, depth + 1);
    }
    ancestors.delete(node);
  }
  visit(value, 0);
}

function checkedError(error: unknown, limits: Limits, max: number): unknown {
  if (error instanceof TimeoutError) return new ORPCError('TIMEOUT', { cause: error });
  if (!(error instanceof ORPCError)) return error;
  inspect(error.data, limits);
  if (bytes(error.message) > max) {
    return new ORPCError(error.code, {
      message: 'Tool error truncated',
      data: { truncated: true },
    });
  }
  return error;
}

/** Check raw values before oRPC collects streams or converts nested Blobs to base64. */
export async function guardOutput(
  call: () => Promise<unknown>,
  signal: AbortSignal | undefined,
  limits: Limits,
  tool?: NetScriptMcpMeta,
): Promise<unknown> {
  const max = Math.min(limits.maxResultBytes, tool?.maxResultBytes ?? Infinity);
  try {
    let pending: Promise<unknown> | undefined;
    const value = await runWithSignal(signal, () => pending = call()).catch((reason) => {
      // An uncooperative handler can finish after the caller has gone away.
      // Release any late output without waiting for the handler or its cleanup.
      if (signal?.aborted) {
        void pending?.then(async (late) => {
          if (late instanceof ReadableStream) await late.cancel(reason);
          else if (isAsyncIteratorObject(late)) await late.return?.();
        }).catch(() => {});
      }
      throw reason;
    });
    if (value instanceof ReadableStream) return await readStream(value, limits, signal);
    if (isAsyncIteratorObject(value)) {
      const maxEvents = Math.min(limits.maxProgressEvents, tool?.maxProgressEvents ?? Infinity);
      return (async function* () {
        let count = 0;
        try {
          for await (const item of value) {
            if (++count > maxEvents) throw new ORPCError(codes.TOOL_PROGRESS_LIMIT_EXCEEDED);
            inspect(item, limits);
            yield item;
          }
          if (!count) throw new ORPCError(codes.TOOL_EMPTY_STREAM_RESULT);
        } catch (error) {
          throw checkedError(error, limits, max);
        }
      })();
    }
    inspect(value, limits);
    return value;
  } catch (error) {
    throw checkedError(error, limits, max);
  }
}

interface ToolRequest {
  notify(notification: { params?: { message?: unknown } }): Promise<void>;
}
interface ToolResult {
  content: readonly { type: string; text?: string }[];
  isError?: boolean;
}
type Call = (args: unknown, ctx: { mcpReq: ToolRequest }) => Promise<ToolResult>;

function oversized(isError = false): ToolResult {
  return {
    isError: true,
    content: [{
      type: 'text',
      text: JSON.stringify({
        code: codes.TOOL_RESULT_TOO_LARGE,
        ...(isError
          ? { data: { truncated: true } }
          : { message: 'Tool result exceeds its byte budget.' }),
      }),
    }],
  };
}

/** Cap the final MCP result after oRPC has built its text and structured copies. */
export function boundedCall(call: Call, limits: Limits, tool: NetScriptMcpMeta): Call {
  return async (args, ctx) => {
    let total = 0;
    const request = ctx.mcpReq;
    const result = await call(args, {
      ...ctx,
      mcpReq: {
        ...request,
        async notify(event) {
          const message = event.params?.message;
          if (typeof message === 'string') {
            const size = bytes(message);
            if (size > limits.maxProgressEventBytes) {
              throw new ORPCError(codes.TOOL_PROGRESS_EVENT_TOO_LARGE);
            }
            total += size;
            if (total > limits.maxExchangeProgressBytes) {
              throw new ORPCError(codes.TOOL_PROGRESS_BYTES_EXCEEDED);
            }
          }
          await request.notify(event);
        },
      },
    });
    const text = result.content[0]?.text;
    if (
      text !== undefined &&
      bytes(text) > Math.min(limits.maxResultBytes, tool.maxResultBytes ?? Infinity)
    ) return oversized(result.isError);
    if (bytes(JSON.stringify(result)) > limits.maxWireResultBytes) return oversized(result.isError);
    return result;
  };
}
