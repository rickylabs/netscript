import type { GitInfo } from '../lib/agentic-lib.ts';
import { OPENROUTER_MODEL_IDS } from '../config/models.ts';
import { CLAUDE_PRINT_WRAPPER, planClaudeCommand } from './adapters/claude-adapter.ts';
import {
  CODEX_OPENROUTER_PROFILE_FILE,
  CODEX_OPENROUTER_PROFILE_NAME,
  materializeCodexOpenRouterProfile,
  renderCodexOpenRouterProfile,
} from './adapters/codex-profile-adapter.ts';
import { inspectCodexHandoff, planCodexCommand } from './adapters/codex-adapter.ts';
import type { RouteIdentity, RuntimeCommand } from './contract.ts';
import { assert, assertEquals } from '@std/assert';

const worktree = '/home/codex/repos/provider-profile-test';
const content = { path: '/home/codex/provider-profile-brief.md' } as const;
const git: GitInfo = {
  found: true,
  branch: 'feature',
  head: '01234567',
  upstream: 'NONE',
  dirty: 0,
};
const handoff = inspectCodexHandoff('use harness\n\n## SKILL\n- netscript-harness\n');

function route(values: Partial<RouteIdentity> = {}): RouteIdentity {
  return {
    agent: 'codex',
    provider: 'openrouter',
    profileId: 'codex-openrouter',
    model: 'z-ai/glm-5.2',
    effort: 'xhigh',
    worktree,
    mobileRequired: false,
    ...values,
  };
}

Deno.test('Codex OpenRouter profile is credential-free Responses TOML with mode 0600', async () => {
  const codexRoute = route();
  const rendered = renderCodexOpenRouterProfile(codexRoute);
  assert(rendered);
  assert(rendered.includes('base_url = "https://openrouter.ai/api/v1"'));
  assert(rendered.includes('env_key = "OPENROUTER_API_KEY"'));
  assert(rendered.includes('wire_api = "responses"'));
  assert(!rendered.includes('experimental_bearer_token'));
  const write: { current: { path: string; content: string; mode: number } | null } = {
    current: null,
  };
  const result = await materializeCodexOpenRouterProfile(
    '/home/codex/.cache/netscript-codex-profile',
    codexRoute,
    {
      ensureDirectory: () => Promise.resolve(),
      writeTextFile: (path, content, mode) => {
        write.current = { path, content, mode };
        return Promise.resolve();
      },
    },
  );
  assertEquals(result.reference, {
    name: CODEX_OPENROUTER_PROFILE_NAME,
    home: '/home/codex/.cache/netscript-codex-profile',
    path: `/home/codex/.cache/netscript-codex-profile/${CODEX_OPENROUTER_PROFILE_FILE}`,
  });
  assertEquals(write.current?.mode, 0o600);
  assertEquals(write.current?.content, rendered);
});

Deno.test('Codex OpenRouter plans select the named isolated profile and child credential', () => {
  const codexRoute = route();
  const command: Extract<RuntimeCommand, { kind: 'launch' }> = {
    kind: 'launch',
    commandId: 'codex-openrouter-launch',
    mode: 'plan',
    route: codexRoute,
    content,
  };
  const home = '/home/codex/.cache/netscript-codex-profile';
  const plan = planCodexCommand({
    command,
    git,
    expectedBranch: 'feature',
    nativeExt4: true,
    handoff,
    profile: {
      name: CODEX_OPENROUTER_PROFILE_NAME,
      home,
      path: `${home}/${CODEX_OPENROUTER_PROFILE_FILE}`,
    },
  });
  assertEquals(plan.diagnostics, []);
  assertEquals(plan.request?.arguments.slice(6, 10), [
    '--profile',
    CODEX_OPENROUTER_PROFILE_NAME,
    '--profile-home',
    home,
  ]);
  assertEquals(plan.request?.arguments.slice(10, 16), [
    '--provider',
    'openrouter',
    '--model',
    'z-ai/glm-5.2',
    '--effort',
    'xhigh',
  ]);
  assertEquals(plan.request?.environment?.bindings, [{
    sourceKey: 'OPENROUTER_API_KEY',
    targetKey: 'OPENROUTER_API_KEY',
  }]);
  assertEquals(plan.request?.environment?.fixedValues, [
    { targetKey: 'CODEX_HOME', value: home },
    { targetKey: 'WSLENV', value: 'OPENROUTER_API_KEY:CODEX_HOME/p' },
  ]);
  assert(!plan.request?.arguments.includes('OPENROUTER_API_KEY'));
});

Deno.test('Codex OpenRouter refuses launch planning without a materialized profile', () => {
  const command: Extract<RuntimeCommand, { kind: 'launch' }> = {
    kind: 'launch',
    commandId: 'codex-profile-missing',
    mode: 'plan',
    route: route(),
    content,
  };
  const plan = planCodexCommand({
    command,
    git,
    expectedBranch: 'feature',
    nativeExt4: true,
    handoff,
  });
  assertEquals(plan.request, null);
  assert(plan.diagnostics.some((entry) => entry.code === 'state_missing'));
});

Deno.test('Claude native and OpenRouter routes use model plus isolated child environments', () => {
  const nativeRoute = route({
    agent: 'claude',
    provider: 'anthropic',
    profileId: 'claude-anthropic-native',
    model: 'claude-native-model-fixture',
    effort: 'high',
  });
  const command: Extract<RuntimeCommand, { kind: 'smoke' }> = {
    kind: 'smoke',
    commandId: 'claude-native',
    mode: 'plan',
    route: nativeRoute,
    level: 'static',
    content,
  };
  const native = planClaudeCommand({ command, nativeExt4: true });
  assertEquals(native.request?.arguments.slice(5, 7), ['--model', 'claude-native-model-fixture']);
  assertEquals(native.providerCompatibility, {
    remoteControl: 'available',
    experimentalNonAnthropicModel: false,
  });
  const openRouter = planClaudeCommand({
    command: {
      ...command,
      commandId: 'claude-openrouter',
      route: route({
        agent: 'claude',
        profileId: 'claude-openrouter',
        model: OPENROUTER_MODEL_IDS.planEvaluator,
        effort: 'max',
      }),
    },
    nativeExt4: true,
  });
  assertEquals(openRouter.providerCompatibility, {
    remoteControl: 'unavailable',
    experimentalNonAnthropicModel: true,
  });
  assertEquals(openRouter.request?.environment?.emptyKeys, ['ANTHROPIC_API_KEY']);
  assertEquals(openRouter.request?.environment?.fixedValues, [{
    targetKey: 'ANTHROPIC_BASE_URL',
    value: 'https://openrouter.ai/api',
  }, {
    targetKey: 'CLAUDE_CONFIG_DIR',
    value: '/home/codex/.config/netscript-agentic/runtime/claude-openrouter',
  }]);
  assertEquals(openRouter.request?.environment?.bindings, [{
    sourceKey: 'OPENROUTER_API_KEY',
    targetKey: 'ANTHROPIC_AUTH_TOKEN',
  }]);
});

Deno.test('Claude OpenRouter launch and resume use the isolated print wrapper', () => {
  const openRouterRoute = route({
    agent: 'claude',
    profileId: 'claude-openrouter',
    model: 'z-ai/glm-5.2',
    effort: 'xhigh',
  });
  const launch = planClaudeCommand({
    command: {
      kind: 'launch',
      commandId: 'claude-openrouter-launch',
      mode: 'plan',
      route: openRouterRoute,
      content,
    },
    nativeExt4: true,
  });
  assertEquals(launch.diagnostics, []);
  assertEquals(launch.request?.arguments.slice(0, 4), [
    'run',
    '--no-lock',
    '--allow-read',
    '--allow-run',
  ]);
  assertEquals(launch.request?.arguments[4], CLAUDE_PRINT_WRAPPER);
  assertEquals(launch.request?.arguments.slice(5), [
    '--model',
    'z-ai/glm-5.2',
    '--effort',
    'xhigh',
    '--prompt',
    content.path,
  ]);
  const sessionId = '019f53f6-dab2-7331-a90f-4b3f1ea33432';
  const resume = planClaudeCommand({
    command: {
      kind: 'resume',
      commandId: 'claude-openrouter-resume',
      mode: 'plan',
      route: { ...openRouterRoute, sessionId },
      session: {
        agent: 'claude',
        sessionId,
        worktree,
        boundary: 'idle',
      },
      content,
    },
    nativeExt4: true,
  });
  assertEquals(resume.diagnostics, []);
  assertEquals(resume.request?.arguments.slice(-2), ['--resume', sessionId]);
});

Deno.test('formal evaluator routes alone receive the child-model request guard', () => {
  const evaluator = planClaudeCommand({
    command: {
      kind: 'launch',
      commandId: 'formal-evaluator',
      mode: 'plan',
      route: route({
        agent: 'claude',
        profileId: 'claude-openrouter',
        presetId: 'claude-evaluator-qwen-3-8-flash',
        model: OPENROUTER_MODEL_IDS.planEvaluator,
        effort: 'max',
      }),
      content,
    },
    nativeExt4: true,
  });
  assertEquals(evaluator.diagnostics, []);
  assert(evaluator.request?.arguments.includes('--enforce-open-evaluator-models'));
  assert(
    evaluator.request?.arguments.some((argument) =>
      argument === '--allow-write=.llm/tmp/agentic/evaluator-policy'
    ),
  );
  assert(evaluator.request?.arguments.some((argument) => argument.startsWith('--allow-net=')));

  const design = planClaudeCommand({
    command: {
      kind: 'launch',
      commandId: 'creative-design',
      mode: 'plan',
      route: route({
        agent: 'claude',
        profileId: 'claude-openrouter',
        model: 'z-ai/glm-5.2',
        effort: 'xhigh',
      }),
      content,
    },
    nativeExt4: true,
  });
  assert(!design.request?.arguments.includes('--enforce-open-evaluator-models'));
  assert(!design.request?.arguments.some((argument) => argument.startsWith('--allow-write')));
  assert(!design.request?.arguments.some((argument) => argument.startsWith('--allow-net')));
});

Deno.test('custom Claude base URL is sanitized and always reports experimental remote unavailable', () => {
  const customRoute = route({
    agent: 'claude',
    provider: 'custom',
    profileId: 'claude-custom',
    model: 'vendor/model',
    effort: 'high',
    baseUrl: 'https://gateway.example.test',
  });
  const plan = planClaudeCommand({
    command: {
      kind: 'smoke',
      commandId: 'claude-custom',
      mode: 'plan',
      route: customRoute,
      level: 'static',
      content,
    },
    nativeExt4: true,
  });
  assertEquals(plan.diagnostics, []);
  assertEquals(plan.providerCompatibility, {
    remoteControl: 'unavailable',
    experimentalNonAnthropicModel: true,
  });
  assertEquals(plan.request?.environment?.fixedValues, [{
    targetKey: 'ANTHROPIC_BASE_URL',
    value: 'https://gateway.example.test',
  }, {
    targetKey: 'CLAUDE_CONFIG_DIR',
    value: '/home/codex/.config/netscript-agentic/runtime/claude-custom',
  }]);
  const rejected = planClaudeCommand({
    command: {
      kind: 'smoke',
      commandId: 'claude-custom-unsafe',
      mode: 'plan',
      route: { ...customRoute, baseUrl: 'http://gateway.example.test' },
      level: 'static',
      content,
    },
    nativeExt4: true,
  });
  assertEquals(rejected.request, null);
  assert(rejected.diagnostics.some((entry) => entry.code === 'unsupported_route'));
});
