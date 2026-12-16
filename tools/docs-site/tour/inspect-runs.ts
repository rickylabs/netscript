// Supply a deterministic telemetry reader to the same read flows that the MCP host uses.
import { NetScriptJobAttributes } from '@netscript/telemetry/attributes';
import type { TelemetryQueryPort, TelemetrySpan } from '@netscript/telemetry/query';
import { createListRunsFlow } from '../../../packages/mcp/src/application/flows/list-runs-flow.ts';
import { createGetRunFlow } from '../../../packages/mcp/src/application/flows/get-run-flow.ts';

const spans: TelemetrySpan[] = ['send-receipt', 'render-pdf'].map((name, i) => ({
  traceId: String(i + 17).padStart(32, '0'),
  spanId: String(i + 1).padStart(16, '0'),
  name,
  kind: 'consumer',
  startTimeUnixMs: 1000 + i * 1000,
  endTimeUnixMs: i ? 2106 : 1041,
  statusCode: i ? 1 : 2,
  ...(!i ? { statusMessage: 'SMTP 451 · Try again later' } : {}),
  attributes: {
    [NetScriptJobAttributes.JOB_ID]: 'job-' + (17 + i),
    [NetScriptJobAttributes.JOB_NAME]: name,
    [NetScriptJobAttributes.JOB_STATUS]: i ? 'succeeded' : 'failed',
    'service.name': 'workers',
  },
  events: [],
  links: [],
}));
const reader: TelemetryQueryPort = {
  querySpans: () => Promise.resolve(spans),
  queryLogs: () =>
    Promise.resolve(spans.map((s, i) => ({
      timeUnixMs: s.startTimeUnixMs + 20,
      traceId: s.traceId,
      severity: i ? 'INFO' : 'WARN',
      body: i ? 'Wrote receipt.pdf' : 'Mail server deferred SO-10480',
      attributes: {},
    }))),
  getTrace: () => Promise.resolve(undefined),
  queryTraces: () => Promise.resolve([]),
  queryMetrics: () => Promise.resolve([]),
  queryResources: () => Promise.resolve([]),
  exportTraces: () => Promise.resolve({ resourceSpans: [] }),
};
Object.assign(globalThis, {
  runTools: {
    list_runs: createListRunsFlow(reader),
    get_run: createGetRunFlow(reader),
  },
});
