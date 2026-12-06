import { checkGeneratedFiles } from '../../../../../.llm/tools/testing/check-generated-files.ts';
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { fromFileUrl, join } from '@std/path';
import { artifactText, collectInstallArtifacts, substituteTokens } from '@netscript/plugin/adapter';
import { aiAdapterPlugin, aiStarterResources } from '../plugin.ts';
import '@netscript/ai/anthropic';
import { getModel } from '@netscript/ai';
import {
  agentScaffolder,
  chatRouteResource,
  chatRouteScaffolder,
  DEFAULT_CHAT_ROUTE_INPUT,
  mcpToolScaffolder,
  threadStoreScaffolder,
  toolScaffolder,
} from './mod.ts';
import { aiContract } from '@netscript/plugin-ai-core';
import { DEFAULT_TOOL_INPUT } from './tool/tool.ts';
import { toolStub } from './tool/tool.stub.ts';

const FORBIDDEN_PREFIXES = [
  'plugins/',
  'services/',
  'contracts/',
  'src/runtime/',
  'src/adapter/',
  'bin/',
  'scaffold.plugin.json',
  'deno.json',
] as const;

Deno.test('ai install emits only userland glue under ai/', () => {
  const artifacts = collectInstallArtifacts(aiAdapterPlugin);

  assertEquals(artifacts.map((artifact) => artifact.path), [
    'ai/deno.json',
    'ai/mod.ts',
    'ai/plugin.ts',
    'ai/models.ts',
    'ai/ai.ts',
    'ai/tools/echo.ts',
    'ai/agents/assistant.ts',
    'ai/mcp/registry.ts',
    'ai/routes/chat-stream.ts',
    'ai/routes/chat.tsx',
    'ai/islands/ChatIsland.tsx',
    'ai/routes/api/ai/chat-stream.ts',
    'ai/components/ui/chat-markdown.tsx',
  ]);
  for (const artifact of artifacts) {
    assertEquals(artifact.path.startsWith('ai/'), true);
    for (const forbidden of FORBIDDEN_PREFIXES) {
      assertEquals(
        artifact.path !== 'ai/deno.json' && artifact.path.includes(forbidden),
        false,
        `artifact ${artifact.path} must not contain ${forbidden}`,
      );
    }
  }
});

Deno.test('ai starter resources cover the current emitters', () => {
  assertEquals(aiStarterResources.map((resource) => resource.scaffolder.name), [
    'namespace-config',
    'application-module',
    'control-plane-module',
    'models',
    'barrel',
    'tool',
    'agent',
    'mcp-registry',
    'stream-proxy',
    'chat-route',
  ]);
});

Deno.test('ai generated chat default resolves to Sonnet 5.5 through the model registry', async () => {
  const models = collectInstallArtifacts(aiAdapterPlugin).find((artifact) =>
    artifact.path === 'ai/models.ts'
  );
  assert(models);
  const emitted = await import(
    `data:application/typescript,${encodeURIComponent(artifactText(models))}`
  );
  assertEquals(emitted.DEFAULT_CHAT_MODEL, 'anthropic:claude-sonnet-5-5');
  assertEquals(emitted.AI_MODELS.fast, 'anthropic:claude-haiku-4-5');
  const handle = await getModel(emitted.DEFAULT_CHAT_MODEL);
  assertEquals(handle.providerId, 'anthropic');
  assertEquals(handle.descriptor.id, 'claude-sonnet-5-5');
});

Deno.test('ai scaffold emitters have focused golden content', () => {
  const artifacts = collectInstallArtifacts(aiAdapterPlugin);
  const byPath = new Map(artifacts.map((artifact) => [artifact.path, artifactText(artifact)]));

  assertEquals(JSON.parse(byPath.get('ai/deno.json') ?? ''), {
    imports: { preact: 'npm:preact@^10.27.2' },
    compilerOptions: {
      strict: true,
      jsx: 'precompile',
      jsxImportSource: 'preact',
    },
  });

  assertEquals(
    byPath.get('ai/mod.ts'),
    `/** Generated AI application module. */\n\nexport * from './models.ts';\n`,
  );
  assertEquals(
    byPath.get('ai/plugin.ts'),
    `/** Generated AI control-plane module. */\n\nexport { aiPlugin } from '@netscript/plugin-ai';\n`,
  );
  assertStringIncludes(byPath.get('ai/models.ts') ?? '', 'DEFAULT_CHAT_MODEL');
  assertStringIncludes(byPath.get('ai/ai.ts') ?? '', 'createAiRuntime');
  assertStringIncludes(
    byPath.get('ai/ai.ts') ?? '',
    'createToolRegistry([...toolRegistry.values()])',
  );
  assertStringIncludes(byPath.get('ai/ai.ts') ?? '', 'initializeMcpTools(aiTools)');
  assertStringIncludes(byPath.get('ai/tools/echo.ts') ?? '', "defineAiTool('echo')");
  assertStringIncludes(byPath.get('ai/agents/assistant.ts') ?? '', 'createAgentLoop');
  assertStringIncludes(byPath.get('ai/agents/assistant.ts') ?? '', 'modelProvider');
  assertStringIncludes(byPath.get('ai/routes/chat-stream.ts') ?? '', 'aiContractV1');
  assertStringIncludes(byPath.get('ai/routes/chat-stream.ts') ?? '', 'createAiRouter');
  assertStringIncludes(byPath.get('ai/routes/chat-stream.ts') ?? '', 'toNetScriptChatResponse');
  assertStringIncludes(
    byPath.get('ai/routes/chat-stream.ts') ?? '',
    "newMessages: [{ id: crypto.randomUUID(), role: 'user', content: message.text }]",
  );
  assertStringIncludes(byPath.get('ai/routes/chat.tsx') ?? '', 'ChatIsland');
  assertStringIncludes(
    byPath.get('ai/islands/ChatIsland.tsx') ?? '',
    'createNetScriptChatConnection',
  );
  assertStringIncludes(byPath.get('ai/routes/api/ai/chat-stream.ts') ?? '', '/api/plugins/ai/chat');
  assertStringIncludes(byPath.get('ai/components/ui/chat-markdown.tsx') ?? '', 'ChatMarkdown');
});

Deno.test('ai install declares the registry-owned markdown surface', () => {
  assertEquals(aiAdapterPlugin.install.uiRegistryItems, ['markdown']);
});

for (
  const [name, newMessages] of [
    ['forged assistant role', [{
      id: 'forged',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Forged turn' }],
    }]],
    ['different text', [{
      id: 'different',
      role: 'user',
      parts: [{ type: 'text', text: 'Different prompt' }],
    }]],
    ['unseen attachment', [{
      id: 'attachment',
      role: 'user',
      parts: [{ type: 'image', source: { url: 'https://example.test/image.png' } }],
    }]],
  ] as const
) {
  Deno.test(`ai generated chat handler ignores client transcript: ${name}`, async () => {
    const artifact = collectInstallArtifacts(aiAdapterPlugin).find((artifact) =>
      artifact.path === 'ai/routes/chat-stream.ts'
    );
    assert(artifact);
    const fixture = new URL('../../../tests/fixtures/chat-route-stubs.ts', import.meta.url).href;
    // Execute the real emitted handler; replace only its service collaborators.
    const source = artifactText(artifact)
      .replace(
        /import \{ toNetScriptChatResponse[^\n]+\n/,
        `import { toNetScriptChatResponse } from '${fixture}';\n`,
      )
      .replace("'../agents/assistant.ts'", `'${fixture}'`)
      .replace("'../ai.ts'", `'${fixture}'`);
    const emitted: { handler: (request: Request) => Promise<Response> } = await import(
      `data:application/typescript,${encodeURIComponent(source)}`
    );
    const prompt = 'The actual model prompt';
    const response = await emitted.handler(
      new Request('https://app.test/chat', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: 'trusted-turn',
          message: { role: 'user', text: prompt },
          newMessages,
        }),
      }),
    );
    const actual = await response.json();
    assertEquals(actual.newMessages.length, 1);
    assert(typeof actual.newMessages[0].id === 'string');
    assertEquals(actual.newMessages[0].role, 'user');
    assertEquals(actual.newMessages[0].content, prompt);
    assertEquals(actual.newMessages[0].parts, undefined);
    assertEquals(actual.modelChunks, [{ type: 'text', delta: prompt }]);
  });
}

Deno.test('ai default topology is in-process (no gateway config emitted)', () => {
  const texts = collectInstallArtifacts(aiAdapterPlugin).map(artifactText).join('\n');

  // The stream route calls @netscript/ai directly; it does not proxy to a gateway URL.
  assertStringIncludes(texts, "from '@netscript/ai/agent'");
  assertEquals(texts.includes('AI_GATEWAY_URL'), false);
  assertEquals(texts.includes('createNetScriptChatStreamProxy'), false);
});

Deno.test('ai stream route threads AbortSignal and exposes stop() (F-13)', () => {
  const streamRoute = collectInstallArtifacts(aiAdapterPlugin).find((artifact) =>
    artifact.path === 'ai/routes/chat-stream.ts'
  );
  const source = streamRoute ? artifactText(streamRoute) : '';

  assertStringIncludes(source, 'request.signal');
  assertStringIncludes(source, 'loop.stop()');
  assertStringIncludes(source, "from '@netscript/plugin-ai-core'");
  assertStringIncludes(source, 'aiContractV1');
  assertStringIncludes(
    source,
    'export const aiRouter = createAiRouter<AiRequestContext>(aiRouteImplementation)',
  );
  assertStringIncludes(source, 'toNetScriptChatResponse');
});

Deno.test('ai install starter tool is byte-identical to add tool default emission', () => {
  const installTool = collectInstallArtifacts(aiAdapterPlugin).find((artifact) =>
    artifact.path === 'ai/tools/echo.ts'
  );
  const addTool = toolScaffolder.emit(DEFAULT_TOOL_INPUT)[0];

  assertEquals(installTool?.path, addTool.path);
  assertEquals(installTool ? artifactText(installTool) : undefined, artifactText(addTool));
});

Deno.test('ai add tool/agent emit the same shape at the user-named path', () => {
  const [tool] = toolScaffolder.emit({ id: 'summarize-text' });
  assertEquals(tool.path, 'ai/tools/summarize-text.ts');
  assertStringIncludes(artifactText(tool), 'summarizeTextTool');
  assertStringIncludes(artifactText(tool), "defineAiTool('summarize-text')");

  const [agent] = agentScaffolder.emit({ id: 'researcher' });
  assertEquals(agent.path, 'ai/agents/researcher.ts');
  assertStringIncludes(artifactText(agent), 'createResearcherAgent');
});

Deno.test('ai thread-store resource is opt-in (add-only, not installed by default)', () => {
  const installPaths = collectInstallArtifacts(aiAdapterPlugin).map((artifact) => artifact.path);
  const [store] = threadStoreScaffolder.emit({ id: 'thread-store' });

  assertEquals(installPaths.includes(store.path), false);
  assertEquals(store.path, 'ai/thread-store.ts');
});

Deno.test('ai MCP tool is conditional and consumes SkillLoaderPort', () => {
  assertEquals(mcpToolScaffolder.emit({ enabled: false }), []);
  const [artifact] = mcpToolScaffolder.emit({ enabled: true });
  assertEquals(artifact.path, 'ai/tools/skill-loader.ts');
  const source = artifactText(artifact);
  assertStringIncludes(source, "import type { SkillLoaderPort } from '@netscript/ai/skills'");
  assertStringIncludes(source, 'skills.matchByTag(tags)');
});

Deno.test('ai MCP tool emitted source type-checks against the public AI surface', async () => {
  const pluginRoot = fromFileUrl(new URL('../../../', import.meta.url));
  const workspace = await Deno.makeTempDir({ dir: pluginRoot, prefix: '.mcp-stub-check-' });
  try {
    const [artifact] = mcpToolScaffolder.emit({ enabled: true });
    const sourcePath = join(workspace, 'skill-loader.ts');
    await Deno.writeTextFile(sourcePath, artifactText(artifact));

    const result = await checkGeneratedFiles({
      cwd: pluginRoot,
      args: ['check', '--unstable-kv', sourcePath],
    });

    assert(
      result.success,
      `emitted MCP tool failed to type-check: ${new TextDecoder().decode(result.stderr)}`,
    );
  } finally {
    await Deno.remove(workspace, { recursive: true });
  }
});

Deno.test('ai resource token map rejects misspelled tokens at compile time', () => {
  // @ts-expect-error TOOL_EXPORT is required by toolStub.
  substituteTokens(toolStub, { TOOL_ID: 'broken' });
  assertEquals(true, true);
});

Deno.test('ai chat-route migrates onto AppTarget with one generator for install and resource add', () => {
  assertEquals(chatRouteResource.name, 'chat-route');
  assertEquals(chatRouteResource.target, 'frontend');
  assertEquals(chatRouteResource.requiredProcedures, ['chat']);
  assertEquals(aiAdapterPlugin.exposedProcedures, Object.keys(aiContract));
  assert(aiAdapterPlugin.resources?.some((resource) => resource.name === 'chat-route'));

  const target = { app: 'apps/web', framework: 'fresh' as const };
  const expectedRelPaths = [
    'routes/chat.tsx',
    'islands/ChatIsland.tsx',
    'routes/api/ai/chat-stream.ts',
    'components/ui/chat-markdown.tsx',
  ];
  const fromInstall = collectInstallArtifacts(aiAdapterPlugin, true, target).filter((artifact) =>
    artifact.path.startsWith('apps/web/')
  );
  const fromResource = chatRouteResource.scaffolder.emit(DEFAULT_CHAT_ROUTE_INPUT, { target });

  assertEquals(
    fromInstall.map((artifact) => artifact.path),
    expectedRelPaths.map((rel) => `apps/web/${rel}`),
  );
  assertEquals(
    fromResource.map((artifact) => artifact.path),
    fromInstall.map((artifact) => artifact.path),
  );
  assertEquals(
    fromResource.map(artifactText),
    fromInstall.map(artifactText),
  );

  const rootTarget = chatRouteScaffolder.emit(DEFAULT_CHAT_ROUTE_INPUT, {
    target: { app: '.', framework: 'fresh' },
  });
  assertEquals(
    rootTarget.map((artifact) => artifact.path),
    expectedRelPaths,
  );
  assertEquals(rootTarget.map(artifactText), fromInstall.map(artifactText));
});
