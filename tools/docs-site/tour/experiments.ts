// Executed in the offline tour. The provider, order data and storage are local fixtures.
import { createAgentLoop, slidingWindowHistory } from '@netscript/ai/agent';
import { createFakeChatModelProvider } from '@netscript/ai/testing';
import { openA2uiStream } from '@netscript/ai/a2ui/express';
import { A2UI_BASIC_CATALOG_ID } from '@netscript/ai/a2ui';
import {
  assertToolCallableByCaller,
  buildGuestCspDirectives,
  filterModelVisibleTools,
  McpUiError,
} from '@netscript/ai/mcp-apps';
import { createInMemorySkillContentSource, createSkillLoader } from '@netscript/ai/skills';
import {
  createChatA2uiChunk,
  type DurableA2uiSurfacePart,
  foldA2uiCustomChunk,
} from '../../../packages/fresh/src/runtime/ai/a2ui/durable-chunks.ts';
import { projectHistoryForModel } from '../../../packages/fresh/src/runtime/ai/a2ui/history-projection.ts';
// Only the in-memory command demo runs here. The service barrel also loads the HTTP logger.
import { CommandError } from '../../../packages/service/src/commands/domain/failure.ts';
import { createCommandExecutor } from '../../../packages/service/src/commands/application/create-command-executor.ts';
import { defineCommand } from '../../../packages/service/src/commands/application/define-command.ts';
import { jsonCodec } from '../../../packages/service/src/commands/application/json-codec.ts';
import {
  createMemoryCommandStore,
  type MemoryCommandBusiness,
} from '@netscript/service/commands/testing';
import { z } from 'zod';
import { toolsFor } from '../../../docs/presentation/tour/order-status.ts';

import { DEVTOOLS_FAMILY, DEVTOOLS_ZONE_IDS, negotiateEnvelope } from '@netscript/devtools-core';
import { decryptWebPushPayload, encryptWebPushPayload } from '@netscript/push-webpush';

const orderId = 'SO-10480';
const orders = [{ orderId, customerId: 'C-17', status: 'Confirmed' }];

function orderAgent(maxSteps: number) {
  const tools = toolsFor({ customerId: 'C-17' }, orders);
  const modelProvider = createFakeChatModelProvider('demo', [
    [{
      type: 'tool-call',
      toolCall: { id: '1', name: 'order-status', arguments: JSON.stringify({ orderId }) },
    }],
    [{ type: 'text', delta: 'Order confirmed.' }],
  ]);
  const loop = createAgentLoop({
    modelProvider,
    tools,
    history: slidingWindowHistory({ maxMessages: 12 }),
  });
  const events = loop.run({
    model: 'demo:orders',
    tools: tools.list(),
    messages: [{ role: 'user', content: 'Check SO-10480' }],
  }, { maxSteps });
  return { events, loop, turns: () => modelProvider.modelIds.length };
}

function trackingStream() {
  const parser = openA2uiStream({ afterRejectedBlock: 'continue' });
  const steps = [
    '<a2ui>\nsurface("tracking")\nroot = Column([Text($/order), Text($/status)])\n$/order = "SO-10480"\n$/status = "Confirmed"\n</a2ui>\n',
    '<a2ui>\nsurface("tracking")\n$/status = "Packed"\n</a2ui>\n',
    '<a2ui>\nsurface("tracking")\n$/status = "Shipped"\n</a2ui>\n',
  ];
  let next = 0;
  return {
    read(truncate: boolean) {
      const step = steps[next++];
      if (!step) throw Error('No further update');
      const wire = truncate ? step.slice(0, step.indexOf('$/status') + 14) : step;
      const parts = [];
      for (let j = 0; j < wire.length; j += 7) parts.push(...parser.feed(wire.slice(j, j + 7)));
      if (truncate || next === steps.length) parts.push(...parser.close());
      const surface = parser.store.getSurface('tracking');
      const values = [...(surface?.components.values() ?? [])]
        .filter((c) => c.component === 'Text')
        .map((c) => parser.store.evaluateDynamicValue('tracking', c.text));
      return { wire, values, parts, finished: truncate || next === steps.length };
    },
  };
}

// Use the same fold as the Fresh session adapter, without importing the server runtime.
function chatSession() {
  const surfaceId = 'tracking';
  const chunks = ['Confirmed', 'Packed', 'Shipped'].map((status, i) =>
    createChatA2uiChunk({
      messageId: 'turn-1',
      seq: i + 1,
      hostOnlyPaths: ['/bin'],
      event: i
        ? {
          version: '1.0',
          updateDataModel: { surfaceId, path: '/status', value: status },
        }
        : {
          version: '1.0',
          createSurface: {
            surfaceId,
            catalogId: A2UI_BASIC_CATALOG_ID,
            components: [{ id: 'root', component: 'Text', text: { '@path': '/status' } }],
            dataModel: { status, bin: 'B-09' },
          },
        },
    })
  );
  const log = [chunks[0]];
  let messages: Array<{ parts: DurableA2uiSurfacePart[] }> = [];
  const seen = new Set<string>();
  function replay() {
    messages = [];
    seen.clear();
    for (const chunk of log) foldA2uiCustomChunk(messages, chunk.value, seen);
  }
  replay();
  return {
    replay,
    append(seq: number, connected: boolean) {
      const chunk = chunks[seq - 1];
      if (!chunk) throw Error('Unknown sequence');
      log.push(chunk);
      if (connected) foldA2uiCustomChunk(messages, chunk.value, seen);
    },
    read(share: boolean) {
      const history = projectHistoryForModel(messages, {
        modelVisiblePathsBySurface: { tracking: share ? ['/status', '/bin'] : [] },
      });
      const part = messages[0].parts[0];
      return {
        log: log.map((c) => c.value.seq),
        seq: part.lastSeq,
        host: part.state.dataModel,
        history,
      };
    },
  };
}

function mcpDesk(appOnly: boolean) {
  const tools = [
    { name: 'order-status', _meta: { ui: { visibility: ['model', 'app'] } } },
    {
      name: 'print-label',
      _meta: {
        ui: { visibility: appOnly ? ['app'] : ['app', 'model'], resourceUri: 'ui://orders/label' },
      },
    },
  ];
  return {
    advertised: filterModelVisibleTools(tools).map((t) => t.name),
    check(caller: 'model' | 'app') {
      try {
        assertToolCallableByCaller(tools[1], caller);
        return 'Allowed';
      } catch (e) {
        if (e instanceof McpUiError) return e.code;
        throw e;
      }
    },
    policy: buildGuestCspDirectives(),
  };
}

const skillSource = createInMemorySkillContentSource([
  {
    id: 'shipping',
    markdown:
      '---\nid: shipping\nname: Shipping\ntags: [delivery]\ndescription: Trace a parcel.\n---\nRead the carrier scan before estimating a delivery date.',
  },
  {
    id: 'returns',
    markdown:
      '---\nid: returns\nname: Returns\ntags: [refund]\ndescription: Check a return.\n---\nFind the receipt and check whether the return window is still open.',
  },
]);
async function skills(tag: string) {
  // display skills.ts
  const loader = createSkillLoader(skillSource);
  const catalog = await loader.list();
  const [match] = await loader.matchByTag([tag]);
  const document = match ? await loader.load(match.skill.id) : undefined;
  // end display
  return { catalog, document };
}

function commandDesk() {
  const store = createMemoryCommandStore();
  const interruption = new Error('Simulated interruption');
  let calls = 0, fail = false;
  const codec = jsonCodec(z.object({ units: z.number() }));
  // display command.ts
  const spec = defineCommand<
    'orders.reserve',
    { units: number },
    { units: number },
    MemoryCommandBusiness
  >({
    name: 'orders.reserve',
    definitionVersion: 1,
    idempotency: {
      scope: ({ actor }) => actor.subject,
      fingerprint: (input) => input,
      response: codec,
    },
    records: { audit: 'required', outbox: 'required' },
    handle: (ctx) => {
      calls++;
      const { units } = ctx.envelope.input;
      ctx.tx.set(orderId, String(units));
      ctx.audit({ action: 'reserved', subject: { type: 'order', id: orderId } });
      ctx.publish({ destination: 'events', topic: 'orders.reserved', payload: { units }, codec });
      if (fail) throw interruption;
      return Promise.resolve({ units });
    },
  });
  // end display
  const executor = createCommandExecutor({ store });
  return async (units: number, interrupt = false) => {
    fail = interrupt;
    let result: string;
    try {
      result = (await executor.execute(spec, {
        input: { units },
        idempotencyKey: 'reserve-order-10480',
        actor: { kind: 'principal', subject: 'C-17' },
        correlationId: 'order-10480',
      })).outcome;
    } catch (error) {
      if (error === interruption) result = 'rolled back';
      else if (error instanceof CommandError) result = error.failure.kind;
      else throw error;
    }
    const { business, receipts, audit, outbox } = store.snapshot();
    return {
      calls,
      result,
      units: Number(business[orderId] ?? 0),
      receipts: receipts.length,
      audit: audit.length,
      outbox: outbox.length,
    };
  };
}

function consolePanel(major: number) {
  // display console.ts
  const decision = negotiateEnvelope(
    [DEVTOOLS_FAMILY],
    { family: 'devtools', major },
  );
  // end display
  return { decision, zones: DEVTOOLS_ZONE_IDS };
}

async function subscription() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ]);
  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const authSecretBytes = crypto.getRandomValues(new Uint8Array(16));
  return { uaPrivateKey: keys.privateKey, uaPublicBytes, authSecretBytes };
}

async function pushDesk() {
  const [phone, laptop] = await Promise.all([subscription(), subscription()]);
  const encode = (v: Uint8Array) =>
    btoa(String.fromCharCode(...v)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const p256dh = encode(phone.uaPublicBytes);
  const auth = encode(phone.authSecretBytes);
  // display push.ts
  const plaintext = new TextEncoder().encode(
    'SO-10480 has shipped.',
  );
  const { body } = await encryptWebPushPayload({
    plaintext,
    uaPublicBase64Url: p256dh,
    authSecretBase64Url: auth,
  });
  // end display
  return {
    body,
    async open(device: 'phone' | 'laptop') {
      try {
        const data = await decryptWebPushPayload({
          body,
          ...(device === 'phone' ? phone : laptop),
        });
        return new TextDecoder().decode(data);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'OperationError') return null;
        throw error;
      }
    },
  };
}
Object.assign(globalThis, {
  experiments: {
    orderAgent,
    trackingStream,
    chatSession,
    mcpDesk,
    skills,
    commandDesk,
    pushDesk,
    consolePanel,
  },
});
