/**
 * @module @netscript/plugin-streams-core/tcp-sse
 *
 * Opt-in plain HTTP/1.1 `Deno.TcpConn` chunked SSE fan-out hub and capability
 * guards for Deno internal loopback listeners.
 */

export {
  canUseTcpConnSseTransport,
  createTcpSseFanoutHub,
  encodeHttp1SseChunk,
  formatSseEventFrame,
  startTcpSseHubOrFallback,
} from './tcp-sse-hub.ts';
export type {
  StartTcpSseHubOptions,
  TcpConnSseCapabilityDecision,
  TcpConnSseCapabilityInput,
  TcpConnSseFallbackReason,
  TcpConnSseFallbackWarning,
  TcpSseAuthDecision,
  TcpSseBroadcastEvent,
  TcpSseFanoutHub,
  TcpSseFanoutHubOptions,
  TcpSseHubStartResult,
  TcpSseRequestInfo,
} from './tcp-sse-hub.ts';
