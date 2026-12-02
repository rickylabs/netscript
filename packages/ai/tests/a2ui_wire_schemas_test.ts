import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl, resolve } from 'jsr:@std/path@1';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  agentCapabilitiesSchema,
  agentToRendererMessageSchema,
  isValidUax31Identifier,
  parseAgentToRendererMessage,
  parseRendererToAgentMessage,
  readRendererCapabilities,
  rendererCapabilitiesSchema,
  rendererToAgentMessageSchema,
} from '../src/a2ui/mod.ts';

const A2UI_ENTRYPOINT = resolve(dirname(fromFileUrl(import.meta.url)), '../src/a2ui/mod.ts');

Deno.test('A2UI v1.0 wire schemas accept all 6 normative AgentToRendererMessage arms', () => {
  const validMessages = [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        sendDataModel: false,
        components: [{ id: 'root', component: 'Text', text: 'Hi', variant: 'body' }],
        dataModel: { count: 1 },
        metadata: { extensions: { custom: true } },
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{ id: 'c1', component: 'Divider', '@catalogId': A2UI_BASIC_CATALOG_ID }],
      },
    },
    {
      version: '1.0',
      updateDataModel: { surfaceId: 's1', path: '/count', value: null },
    },
    {
      version: '1.0',
      deleteSurface: { surfaceId: 's1' },
    },
    {
      version: '1.0',
      callRendererFunction: {
        functionCallId: 'fc-1',
        callFunction: {
          '@call': 'formatNumber',
          catalogId: A2UI_BASIC_CATALOG_ID,
          args: { value: 42 },
        },
      },
    },
    {
      version: '1.0',
      agentFunctionResponse: { functionCallId: 'fc-2', value: { ok: true } },
    },
    {
      version: '1.0',
      agentFunctionResponse: {
        functionCallId: 'fc-3',
        error: { code: 'FAILED', message: 'Boom' },
      },
    },
  ];

  for (const msg of validMessages) {
    const parsed = parseAgentToRendererMessage(msg);
    assert(parsed.ok, `Expected valid agent-to-renderer message: ${JSON.stringify(msg)}`);
    const std = agentToRendererMessageSchema['~standard'].validate(msg);
    assert(!('then' in std) && 'value' in std);
  }
});

Deno.test('A2UI v1.0 wire schemas reject "v1.0", createSurface.catalogs, and malformed arms', () => {
  const invalidMessages = [
    // Wrong wire literal "v1.0"
    { version: 'v1.0', deleteSurface: { surfaceId: 's1' } },
    // Disallowed createSurface.catalogs array
    {
      version: '1.0',
      createSurface: { surfaceId: 's1', catalogs: [A2UI_BASIC_CATALOG_ID] },
    },
    // Missing updateDataModel.value (explicit null is required to delete)
    { version: '1.0', updateDataModel: { surfaceId: 's1', path: '/x' } },
    // callRendererFunction.callFunction missing required catalogId
    {
      version: '1.0',
      callRendererFunction: {
        functionCallId: 'fc-1',
        callFunction: { '@call': 'formatNumber', args: { value: 1 } },
      },
    },
    // FunctionResponse carrying BOTH value and error
    {
      version: '1.0',
      agentFunctionResponse: {
        functionCallId: 'fc-1',
        value: 1,
        error: { code: 'E', message: 'both' },
      },
    },
    // FunctionResponse carrying NEITHER value nor error
    { version: '1.0', agentFunctionResponse: { functionCallId: 'fc-1' } },
    // Invalid UAX #31 component ID
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{ id: '1bad', component: 'Text', text: 'x' }],
      },
    },
    // Prototype key injection in component
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [JSON.parse('{"id":"root","component":"Text","__proto__":{"x":1}}')],
      },
    },
    // Empty components array rejected
    { version: '1.0', createSurface: { surfaceId: 's1', components: [] } },
    // Reserved implicit Surface component type rejected
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{ id: 'root', component: 'Surface', child: 'c1' }],
      },
    },
    // Duplicate component IDs in one message rejected
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [
          { id: 'dup', component: 'Text', text: 'a' },
          { id: 'dup', component: 'Text', text: 'b' },
        ],
      },
    },
    // Reserved a2ui_* and non-UAX #31 extension keys rejected (B6)
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        metadata: { extensions: { a2ui_reserved: true } },
      },
    },
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        metadata: { extensions: { 'bad-key': 1 } },
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [
          { id: 'c1', component: 'Text', text: 'hi', '@metadata': { a2ui_internal: 1 } },
        ],
      },
    },
  ];

  for (const msg of invalidMessages) {
    const parsed = parseAgentToRendererMessage(msg);
    assertEquals(parsed.ok, false, `Expected rejection for ${JSON.stringify(msg)}`);
  }
});

Deno.test('A2UI v1.0 wire schemas validate all 4 RendererToAgentMessage arms and XOR constraints', () => {
  const valid = [
    {
      version: '1.0',
      action: {
        name: 'incident.acknowledge',
        surfaceId: 's1',
        sourceComponentId: 'ackBtn',
        timestamp: '2026-12-02T15:00:00Z',
        context: { intentId: 'intent-1' },
      },
    },
    {
      version: '1.0',
      callAgentFunction: {
        surfaceId: 's1',
        functionCallId: 'fc-1',
        callFunction: { '@call': 'refreshMetrics', args: { id: 'inc-1' } },
      },
    },
    {
      version: '1.0',
      rendererFunctionResponse: { functionCallId: 'fc-9', value: 'done' },
    },
    {
      version: '1.0',
      error: {
        code: 'VALIDATION_FAILED',
        surfaceId: 's1',
        path: '/components/0/text',
        message: 'Missing text',
      },
    },
    {
      version: '1.0',
      error: { code: 'TIMEOUT', functionCallId: 'fc-9', message: 'Timed out' },
    },
    {
      version: '1.0',
      error: { code: 'UNKNOWN_CATALOG', surfaceId: 's1', message: 'Missing catalog' },
    },
  ];

  for (const msg of valid) {
    const parsed = parseRendererToAgentMessage(msg);
    assert(parsed.ok, `Expected valid renderer-to-agent message: ${JSON.stringify(msg)}`);
    const std = rendererToAgentMessageSchema['~standard'].validate(msg);
    assert(!('then' in std) && 'value' in std);
  }

  const invalid = [
    // Structured error missing path
    { version: '1.0', error: { code: 'VALIDATION_FAILED', surfaceId: 's1', message: 'bad' } },
    // Generic error setting BOTH surfaceId and functionCallId
    {
      version: '1.0',
      error: { code: 'TIMEOUT', surfaceId: 's1', functionCallId: 'fc-1', message: 'both' },
    },
    // Generic error setting NEITHER surfaceId nor functionCallId
    { version: '1.0', error: { code: 'TIMEOUT', message: 'neither' } },
    // Action missing context or invalid ISO timestamp or reserved extension key
    {
      version: '1.0',
      action: {
        name: 'go',
        surfaceId: 's1',
        sourceComponentId: 'b1',
        timestamp: '2026-12-02T15:00:00Z',
      },
    },
    {
      version: '1.0',
      action: {
        name: 'go',
        surfaceId: 's1',
        sourceComponentId: 'b1',
        timestamp: 'not-a-timestamp',
        context: {},
      },
    },
    {
      version: '1.0',
      action: {
        name: 'go',
        surfaceId: 's1',
        sourceComponentId: 'b1',
        timestamp: '2026-02-30T00:00:00Z',
        context: {},
      },
    },
    {
      version: '1.0',
      callAgentFunction: {
        surfaceId: 's1',
        functionCallId: 'fc-proto-arg',
        callFunction: {
          '@call': 'add',
          args: JSON.parse('{"nested":{"__proto__":{"polluted":true}}}'),
        },
      },
    },
    {
      version: '1.0',
      action: {
        name: 'go',
        surfaceId: 's1',
        sourceComponentId: 'b1',
        timestamp: '2026-12-02T15:00:00Z',
        context: {},
        metadata: { extensions: { a2ui_forged: true } },
      },
    },
  ];

  for (const msg of invalid) {
    assertEquals(parseRendererToAgentMessage(msg).ok, false);
  }

  // Generic error must NOT carry own undefined key for the omitted discriminant
  const parsedErr = parseRendererToAgentMessage({
    version: '1.0',
    error: { code: 'TIMEOUT', functionCallId: 'fc-9', message: 'Timed out' },
  });
  assert(parsedErr.ok && 'error' in parsedErr.value);
  assertEquals(Object.hasOwn(parsedErr.value.error, 'surfaceId'), false);
});

Deno.test('A2UI v1.0 capabilities and UAX #31 identifier helper behave strictly', () => {
  assert(isValidUax31Identifier('IncidentCard'));
  assert(isValidUax31Identifier('_root_1'));
  assertEquals(isValidUax31Identifier(''), false);
  assertEquals(isValidUax31Identifier('1bad'), false);
  assertEquals(isValidUax31Identifier('bad-name'), false);

  const agentCap = agentCapabilitiesSchema['~standard'].validate({
    '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID], acceptsInlineCatalogs: false },
  });
  assert(!('then' in agentCap) && 'value' in agentCap);

  const rendererCap = rendererCapabilitiesSchema['~standard'].validate({
    '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] },
  });
  assert(!('then' in rendererCap) && 'value' in rendererCap);

  const extracted = readRendererCapabilities({
    a2uiRendererCapabilities: { '1.0': { supportedCatalogIds: [A2UI_BASIC_CATALOG_ID] } },
  });
  assertEquals(extracted?.['1.0'].supportedCatalogIds, [A2UI_BASIC_CATALOG_ID]);
  assertEquals(readRendererCapabilities({ a2uiRendererCapabilities: { '2.0': {} } }), undefined);
});

Deno.test('@netscript/ai/a2ui has ZERO runtime npm, node:, or @netscript/* dependencies', async () => {
  const cmd = new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', '--no-lock', A2UI_ENTRYPOINT],
    stdout: 'piped',
    stderr: 'piped',
  });
  const out = await cmd.output();
  assertEquals(out.code, 0, new TextDecoder().decode(out.stderr));

  const info = JSON.parse(new TextDecoder().decode(out.stdout)) as {
    npmPackages?: Record<string, unknown>;
    modules?: Array<{ specifier: string }>;
  };
  assertEquals(
    Object.keys(info.npmPackages ?? {}),
    [],
    'Expected zero npm packages in @netscript/ai/a2ui',
  );
  const specifiers = (info.modules ?? []).map((m) => m.specifier);
  assertEquals(
    specifiers.filter((s) => s.startsWith('node:')),
    [],
    'Expected zero node: imports in @netscript/ai/a2ui',
  );
  assertEquals(
    specifiers.filter((s) => s.includes('@netscript/')),
    [],
    'Expected zero @netscript/* imports in @netscript/ai/a2ui',
  );
});
