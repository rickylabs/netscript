import { DESIGN_GUIDANCE } from '../../../../kernel/assets/design-guidance.generated.ts';
import { EMBEDDED_AGENT_TOOL_FILES } from '../../../../kernel/assets/agent-tools.generated.ts';
import {
  assert,
  assertEquals,
  assertFalse,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';
import { dirname, join } from '@std/path';
import { parse as parseJsonc } from '@std/jsonc';
import { format, increment, parse } from '@std/semver';
import { NETSCRIPT_RELEASE_VERSION } from '../../../../kernel/constants/jsr-specifiers.ts';
import { EMBEDDED_SKILL_FILES } from '../../../../kernel/assets/skills.generated.ts';
import { DenoAgentInitFileSystem } from './agent-init-file-system.ts';
import {
  type AspireAgentInitializer,
  RETIRED_ASPIRE_WORKFLOW_SKILLS,
} from './aspire-agent-initializer.ts';
import { initAgent } from './init-agent.ts';
import { TOOL_NAMES } from '@netscript/mcp';
import { describeAgentInitResolution } from './hosts/agent-host-resolution.ts';
import type { AgentDocsGenerator } from './agent-docs-generator.ts';

const SUCCESSFUL_ASPIRE_INITIALIZER: AspireAgentInitializer = {
  initialize: () => Promise.resolve({ ok: true }),
};

const OPENAPI_TOOL_TRIAD = [
  'list_api_services',
  'list_service_operations',
  'get_operation_schema',
] as const;
const MIGRATION_TARGET_SPECIFIER = `jsr:@netscript/cli@${
  format(increment(parse(NETSCRIPT_RELEASE_VERSION), 'patch', {}))
}`;

const FIXTURE_DOCS_GENERATOR: AgentDocsGenerator = {
  generate: () =>
    Promise.resolve({
      frameworkVersion: NETSCRIPT_RELEASE_VERSION,
      proseFileCount: 2,
      apiPackageCount: 1,
      apiExportCount: 2,
      files: {
        'llms.txt': '# NetScript\n\n## Task router\n',
        'llms-full.txt': 'complete docs\n',
        'pages/services-sdk/services/index.md':
          '# Services\n\nBuild a typed client for a service using the generated contract.\n',
        'deno-doc/config.txt': 'config API\n',
        'MANIFEST.md': 'Start at `.netscript/docs/llms.txt`.\n',
      },
    }),
};

Deno.test('agent init writes canonical skills, Claude bridge, and marked AGENTS idempotently', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await fs.writeText(
      join(root, '.mcp.json'),
      '{"custom":true,"mcpServers":{"other":{"command":"other"}}}\n',
    );
    await fs.writeText(join(root, 'AGENTS.md'), '# Project guide\n\nKeep me.\n');
    const first = await initAgent({ projectRoot: root, host: 'claude' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const config = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    assertEquals(config.mcpServers.netscript.command, 'deno');
    assertEquals(config.mcpServers.netscript.args, [
      'run',
      '--no-lock',
      '--minimum-dependency-age=0',
      '--config',
      join(root, 'deno.json'),
      '-A',
      `jsr:@netscript/cli@${NETSCRIPT_RELEASE_VERSION}`,
      'agent',
      'mcp',
      '--project-root',
      root,
    ]);
    assertEquals(config.mcpServers.aspire, {
      command: 'aspire',
      args: ['agent', 'mcp'],
    });
    assertEquals(config.custom, true);
    assertEquals(config.mcpServers.other.command, 'other');
    assertStringIncludes(
      await Deno.readTextFile(join(root, '.agents/skills/netscript/SKILL.md')),
      'NetScript',
    );
    assertStringIncludes(
      await Deno.readTextFile(join(root, '.claude/skills/repo-skills/SKILL.md')),
      '.agents/skills/',
    );
    assertStringIncludes(
      await Deno.readTextFile(join(root, 'AGENTS.md')),
      'netscript plugin doctor',
    );
    const agents = await Deno.readTextFile(join(root, 'AGENTS.md'));
    assertStringIncludes(agents, '# Project guide\n\nKeep me.');
    for (const expected of ['aspire', 'deno', 'help.md', 'aspire otel']) {
      assertStringIncludes(agents, expected);
    }
    assertStringIncludes(
      agents,
      'Before implementing an unfamiliar NetScript API or architecture, call MCP `find_guidance` with the task.',
    );
    for (const skill of ['netscript', 'netscript-build']) {
      assertStringIncludes(
        await Deno.readTextFile(join(root, `.agents/skills/${skill}/SKILL.md`)),
        'find_guidance',
      );
    }
    assertEquals(first.hosts, ['claude']);
    const second = await initAgent({ projectRoot: root, host: 'claude' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertEquals(second.changedFiles, []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#1674 root guidance points to the build spine and app guide', async () => {
  const root = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'vscode' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const agents = await Deno.readTextFile(join(root, 'AGENTS.md'));
    for (
      const expected of [
        'database-derived schemas → contract → service → typed SDK and query factories → `definePage` composition → islands',
        "The app build guide at `apps/<app>/AGENTS.md` explains the local examples and the project's `definePage`, `withResource`, and `withForm` composition conventions; read it before app work instead of inventing a parallel pattern, and use MCP `find_guidance` or the installed offline docs for `defineRouteContract`, `staleTime`, dehydration, and optimistic UI.",
        '`netscript ui:add page <path> --island`',
        '`netscript ui:add island <Name> --query`',
      ]
    ) {
      assertStringIncludes(agents, expected);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#1672 root guidance teaches Deno inspection before implementation', async () => {
  const root = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'vscode' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const agents = await Deno.readTextFile(join(root, 'AGENTS.md'));
    for (
      const expected of [
        'Read https://deno.com/agents.md and set up Deno in this project.',
        '`deno doc <module>`',
        '`deno doc --filter <symbol> <module>`',
        '`deno info`',
        '`deno eval`',
        'These come before reading package source over HTTP.',
        '`deno outdated`',
        '`deno why`',
        '`deno add`',
        '`deno task check`',
        '`deno task test`',
        '`deno task lint`',
        '`deno task fmt:check`',
        'A run is not finished until `deno task test` has run.',
        'call the `deno` skill',
      ]
    ) {
      assertStringIncludes(agents, expected);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#1675 installs canonical skills and a Claude discovery bridge', async () => {
  const allRoot = await Deno.makeTempDir();
  const nonClaudeRoot = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await initAgent({ projectRoot: allRoot, host: 'all' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const manifest = JSON.parse(EMBEDDED_SKILL_FILES['manifest.json']) as {
      readonly files: readonly string[];
    };
    for (const path of manifest.files.filter((path) => path !== 'manifest.json')) {
      const canonical = await Deno.readTextFile(join(allRoot, '.agents', 'skills', path));
      const expected = path === 'netscript-design/SKILL.md'
        ? EMBEDDED_SKILL_FILES[path].replaceAll(
          DESIGN_GUIDANCE.releaseRefToken,
          `v${NETSCRIPT_RELEASE_VERSION}`,
        )
        : EMBEDDED_SKILL_FILES[path];
      assertEquals(canonical, expected, `Canonical skill diverged at ${path}`);
      assertFalse(await fs.exists(join(allRoot, '.claude', 'skills', path)));
    }

    await initAgent({ projectRoot: nonClaudeRoot, host: 'vscode' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assert(await fs.exists(join(nonClaudeRoot, '.agents/skills/netscript/SKILL.md')));
    assertFalse(await fs.exists(join(nonClaudeRoot, '.claude')));
    const agents = await Deno.readTextFile(join(nonClaudeRoot, 'AGENTS.md'));
    for (const skill of ['netscript', 'netscript-build', 'netscript-operate', 'aspire', 'deno']) {
      assertStringIncludes(agents, `Call the \`${skill}\` skill`);
    }
  } finally {
    await Deno.remove(allRoot, { recursive: true });
    await Deno.remove(nonClaudeRoot, { recursive: true });
  }
});

Deno.test('agent init selects VS Code and detect-or-all host table', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await fs.writeText(
      join(root, '.vscode/mcp.json'),
      '{"custom":true,"servers":{"other":{"command":"other"}}}\n',
    );
    const all = await initAgent({ projectRoot: root, host: 'all' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertEquals(all.hosts, ['claude', 'vscode', 'opencode']);
    assert(await fs.exists(join(root, 'opencode.json')));
    const vscode = JSON.parse(
      await Deno.readTextFile(join(root, '.vscode/mcp.json')),
    );
    assertEquals(vscode.servers.netscript.command, 'deno');
    assertEquals(vscode.servers.netscript.args, [
      'run',
      '--no-lock',
      '--minimum-dependency-age=0',
      '--config',
      join(root, 'deno.json'),
      '-A',
      `jsr:@netscript/cli@${NETSCRIPT_RELEASE_VERSION}`,
      'agent',
      'mcp',
      '--project-root',
      root,
    ]);
    assertEquals(vscode.servers.aspire, {
      command: 'aspire',
      args: ['agent', 'mcp'],
    });
    assertEquals(vscode.custom, true);
    assertEquals(vscode.servers.other.command, 'other');
    const only = await Deno.makeTempDir();
    try {
      await Deno.mkdir(join(only, '.vscode'));
      assertEquals(
        (await initAgent({ projectRoot: only }, {
          fs,
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        })).hosts,
        ['vscode'],
      );
    } finally {
      await Deno.remove(only, { recursive: true });
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('agent init applies native editor configuration for none, Zed, and VS Code', async () => {
  const fs = new DenoAgentInitFileSystem();
  const roots = await Promise.all([
    Deno.makeTempDir(),
    Deno.makeTempDir(),
    Deno.makeTempDir(),
  ]);
  const [noneRoot, zedRoot, vscodeRoot] = roots;
  try {
    await initAgent({ projectRoot: noneRoot, host: 'claude', editor: 'none' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertFalse(await fs.exists(join(noneRoot, '.zed')));
    assertFalse(await fs.exists(join(noneRoot, '.vscode')));

    await fs.writeText(
      join(zedRoot, '.zed/settings.json'),
      '{"custom":true,"context_servers":{"other":{"command":"other"}}}\n',
    );
    await initAgent({ projectRoot: zedRoot, host: 'claude', editor: 'zed' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const zed = JSON.parse(await Deno.readTextFile(join(zedRoot, '.zed/settings.json')));
    assertEquals(zed.custom, true);
    assertEquals(zed.context_servers.other.command, 'other');
    assertEquals(zed.context_servers.netscript.command, 'deno');
    assertEquals(zed.context_servers.netscript.args.slice(0, 3), [
      'run',
      '--no-lock',
      '--minimum-dependency-age=0',
    ]);
    assertEquals(zed.context_servers.aspire.command, 'aspire');
    assert(zed.lsp.deno.settings.deno.enable);
    assert(await fs.exists(join(zedRoot, '.zed/debug.json')));
    assertFalse(await fs.exists(join(zedRoot, '.vscode/mcp.json')));

    await initAgent({ projectRoot: vscodeRoot, host: 'claude', editor: 'vscode' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const vscode = JSON.parse(
      await Deno.readTextFile(join(vscodeRoot, '.vscode/mcp.json')),
    );
    assertEquals(vscode.servers.netscript.command, 'deno');
    assertEquals(vscode.servers.aspire.command, 'aspire');
    assert(await fs.exists(join(vscodeRoot, '.vscode/settings.json')));
    assertFalse(await fs.exists(join(vscodeRoot, '.zed/settings.json')));
  } finally {
    await Promise.all(roots.map((root) => Deno.remove(root, { recursive: true })));
  }
});

Deno.test('agent init detects one existing editor and rejects an ambiguous project', async () => {
  const detectedRoot = await Deno.makeTempDir();
  const ambiguousRoot = await Deno.makeTempDir();
  const fs = new DenoAgentInitFileSystem();
  try {
    await Deno.mkdir(join(detectedRoot, '.zed'));
    await initAgent({ projectRoot: detectedRoot, host: 'claude' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assert(await fs.exists(join(detectedRoot, '.zed/settings.json')));

    await Deno.mkdir(join(ambiguousRoot, '.zed'));
    await Deno.mkdir(join(ambiguousRoot, '.vscode'));
    await assertRejects(
      () =>
        initAgent({ projectRoot: ambiguousRoot, host: 'claude' }, {
          fs,
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        }),
      Error,
      'pass --editor zed, --editor vscode, or --editor none',
    );
  } finally {
    await Deno.remove(detectedRoot, { recursive: true });
    await Deno.remove(ambiguousRoot, { recursive: true });
  }
});

Deno.test('S-18 prior-release host stays pinned until agent init and restart exposes the tool triad', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    const fixtureRoot = new URL('./fixtures/', import.meta.url);
    await fs.writeText(
      join(root, '.mcp.json'),
      await Deno.readTextFile(new URL('prior-release.mcp.json', fixtureRoot)),
    );
    await fs.writeText(join(root, 'deno.json'), '{"workspace":[]}\n');
    const priorTools = JSON.parse(
      await Deno.readTextFile(new URL('prior-release-tools.json', fixtureRoot)),
    ) as readonly string[];
    const before = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    const priorSpecifier = before.mcpServers.netscript.args[4] as string;
    assertMatch(priorSpecifier, /^jsr:@netscript\/cli@\d+\.\d+\.\d+$/);
    assertFalse(priorSpecifier === MIGRATION_TARGET_SPECIFIER);
    for (const tool of OPENAPI_TOOL_TRIAD) assertFalse(priorTools.includes(tool));

    await initAgent({ projectRoot: root, host: 'claude' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      cliSpecifier: MIGRATION_TARGET_SPECIFIER,
    });
    const after = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    assertEquals(after.project, 'prior-release-fixture');
    assertEquals(after.mcpServers.other.command, 'other');
    assertEquals(after.mcpServers.netscript.args[6], MIGRATION_TARGET_SPECIFIER);

    const restartedTools = await listToolsAfterHostRestart(root);
    assertEquals(restartedTools, [...TOOL_NAMES]);
    for (const tool of OPENAPI_TOOL_TRIAD) assert(restartedTools.includes(tool));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('VS Code-only agent init never emits or delegates to the Claude skill tree', async () => {
  const explicitRoot = await Deno.makeTempDir();
  const detectedRoot = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    let calls = 0;
    const initializer: AspireAgentInitializer = {
      initialize() {
        calls++;
        return Promise.resolve({ ok: true });
      },
    };

    await initAgent({ projectRoot: explicitRoot, host: 'vscode' }, {
      fs,
      aspireAgentInitializer: initializer,
    });
    assertEquals(calls, 0);
    assert(await fs.exists(join(explicitRoot, '.agents/skills/netscript/SKILL.md')));
    assertFalse(await fs.exists(join(explicitRoot, '.claude')));
    assert(await fs.exists(join(explicitRoot, 'AGENTS.md')));
    assert(await fs.exists(join(explicitRoot, '.vscode/mcp.json')));

    await Deno.mkdir(join(detectedRoot, '.vscode'));
    const detected = await initAgent({ projectRoot: detectedRoot }, {
      fs,
      aspireAgentInitializer: initializer,
    });
    assertEquals(detected.hosts, ['vscode']);
    assertEquals(calls, 0);
    assert(await fs.exists(join(detectedRoot, '.agents/skills/netscript/SKILL.md')));
    assertFalse(await fs.exists(join(detectedRoot, '.claude')));
    assert(await fs.exists(join(detectedRoot, 'AGENTS.md')));
    assert(await fs.exists(join(detectedRoot, '.vscode/mcp.json')));
  } finally {
    await Deno.remove(explicitRoot, { recursive: true });
    await Deno.remove(detectedRoot, { recursive: true });
  }
});

Deno.test('agent init rejects a bundle whose manifest hash does not match', async () => {
  const root = await Deno.makeTempDir();
  try {
    await assertRejects(
      () =>
        initAgent({ projectRoot: root, host: 'claude' }, {
          fs: new DenoAgentInitFileSystem(),
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
          bundle: {
            files: { 'manifest.json': '{"files":["manifest.json"]}' },
            hash: 'not-the-real-hash',
          },
        }),
      Error,
      'Skill bundle hash mismatch',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('installed skill routing resolves to installed skills or help', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await initAgent({ projectRoot: root, host: 'claude' }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const manifest = JSON.parse(EMBEDDED_SKILL_FILES['manifest.json']) as {
      readonly skills: readonly string[];
    };
    const installed = new Set([...manifest.skills, 'help.md']);
    for (const skill of manifest.skills) {
      const installedPath = join(root, '.agents/skills', skill, 'SKILL.md');
      assert(await fs.exists(installedPath), `${skill} was not installed`);
      const text = await Deno.readTextFile(installedPath);
      for (
        const section of text.matchAll(
          /## (?:Routing|Hand-offs)\n([\s\S]*?)(?=\n## |$)/g,
        )
      ) {
        for (const line of section[1].split('\n')) {
          const route = line.match(
            /^\|[^|]+\|\s*(?:`([^` ]+)`|\[(?:`([^` ]+)`|([^\]]+))\]\(([^)]+)\))\s*\|$/,
          );
          if (!route) continue;
          const target = route[1] ?? route[2] ?? route[3];
          const href = route[4];
          assert(installed.has(target), `${skill} routes to missing ${target}`);
          if (href) {
            const linkedPath = join(dirname(installedPath), href);
            assert(
              await fs.exists(linkedPath),
              `${skill} route ${target} links to missing ${href}`,
            );
          }
        }
      }
      for (const match of text.matchAll(/`([^` ]+)` skill/g)) {
        assert(
          installed.has(match[1]),
          `${skill} routes to missing ${match[1]}`,
        );
      }
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('Aspire 17.0.0 agent init owns project wiring natively without invoking aspire agent init', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    let calls = 0;
    const initializer: AspireAgentInitializer = {
      initialize() {
        calls++;
        return Promise.resolve({ ok: true });
      },
    };
    const first = await initAgent({ projectRoot: root, host: 'claude' }, {
      fs,
      aspireAgentInitializer: initializer,
    });
    const canonicalHash = await sha256(
      await Deno.readTextFile(join(root, '.agents/skills/aspire/SKILL.md')),
    );
    const second = await initAgent({ projectRoot: root, host: 'claude' }, {
      fs,
      aspireAgentInitializer: initializer,
    });
    assertEquals(calls, 0);
    assertEquals(first.messages, []);
    assertEquals(
      await sha256(await Deno.readTextFile(join(root, '.agents/skills/aspire/SKILL.md'))),
      canonicalHash,
    );
    for (const skill of RETIRED_ASPIRE_WORKFLOW_SKILLS) {
      assertFalse(await fs.exists(join(root, '.agents', 'skills', skill, 'SKILL.md')));
      assertFalse(await fs.exists(join(root, '.claude', 'skills', skill, 'SKILL.md')));
    }
    const config = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    assertEquals(config.mcpServers.aspire, { command: 'aspire', args: ['agent', 'mcp'] });
    assertEquals(second.changedFiles, []);
    assertEquals(second.messages, []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.test('agent init writes Aspire MCP config cleanly even without an Aspire initializer dependency', async () => {
  const root = await Deno.makeTempDir();
  try {
    const result = await initAgent({ projectRoot: root, host: 'claude' }, {
      fs: new DenoAgentInitFileSystem(),
    });
    assertEquals(result.messages, []);
    const config = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    assertEquals(config.mcpServers.aspire, { command: 'aspire', args: ['agent', 'mcp'] });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('agent init does not invoke failing or hanging legacy Aspire initializers', async () => {
  const root = await Deno.makeTempDir();
  try {
    let calls = 0;
    const throwing: AspireAgentInitializer = {
      initialize: () => {
        calls++;
        return Promise.reject(new Error('aspire is unavailable'));
      },
    };
    const result = await initAgent({ projectRoot: root, host: 'claude' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: throwing,
    });
    assertEquals(calls, 0);
    assertEquals(result.messages, []);
    const config = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    assertEquals(config.mcpServers.aspire.args, ['agent', 'mcp']);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('agent init installs the complete diagnostic surface', async () => {
  const root = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'claude' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const manifest = JSON.parse(EMBEDDED_SKILL_FILES['manifest.json']) as {
      readonly skills: readonly string[];
    };
    assertEquals(manifest.skills, [
      'netscript',
      'netscript-operate',
      'netscript-build',
      'netscript-design',
      'netscript-design-review',
      'aspire',
      'deno',
    ]);
    for (const path of ['aspire/SKILL.md', 'deno/SKILL.md', 'help.md']) {
      assert(
        await new DenoAgentInitFileSystem().exists(
          join(root, '.agents', 'skills', path),
        ),
      );
    }

    const installed = new Set(manifest.skills);
    const routingPaths = [
      ...manifest.skills.map((skill) => `${skill}/SKILL.md`),
      'help.md',
    ];
    const referenced = new Set<string>();
    const dangling = new Set<string>();
    for (const path of routingPaths) {
      const markdown = await Deno.readTextFile(
        join(root, '.agents', 'skills', path),
      );
      for (const reference of extractSkillReferences(markdown)) {
        referenced.add(reference);
        if (!installed.has(reference)) dangling.add(`${path} -> ${reference}`);
      }
    }
    assertEquals([...dangling], []);
    assertEquals([...referenced].sort(), [
      'aspire',
      'deno',
      'netscript-build',
      'netscript-design',
      'netscript-design-review',
      'netscript-operate',
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('S9 installs discoverable design guidance and a canonical local reference for every host', async () => {
  const { items } = JSON.parse(
    await Deno.readTextFile(
      new URL('../../../../../../../packages/fresh-ui/registry.json', import.meta.url),
    ),
  ) as { items: Array<{ name: string; type: string; meta?: { preset?: unknown } }> };
  const presets = items.filter((item) =>
    item.type === 'registry:theme' && item.meta?.preset !== undefined
  ).map((item) => item.name.slice('theme-'.length));
  const guidelines = await Deno.readTextFile(
    new URL('../../../../../../../docs/design-system/GUIDELINES.md', import.meta.url),
  );
  const themes: string[] = [];
  for await (
    const entry of Deno.readDir(
      new URL('../../../../../../../docs/design-system/themes/', import.meta.url),
    )
  ) {
    if (entry.isDirectory && !entry.name.startsWith('_')) themes.push(entry.name);
  }
  for (const host of ['claude', 'vscode', 'opencode'] as const) {
    const root = await Deno.makeTempDir();
    try {
      const dependencies = {
        fs: new DenoAgentInitFileSystem(),
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      };
      await initAgent({ projectRoot: root, host }, dependencies);
      const skill = await Deno.readTextFile(join(root, '.agents/skills/netscript-design/SKILL.md'));
      const review = await Deno.readTextFile(
        join(root, '.agents/skills/netscript-design-review/SKILL.md'),
      );
      assertStringIncludes(review, 'name: netscript-design-review');
      assertStringIncludes(
        await Deno.readTextFile(join(root, 'AGENTS.md')),
        '`netscript-design-review`',
      );
      assertStringIncludes(skill, 'name: netscript-design');
      assertStringIncludes(skill, 'references/GUIDELINES.md');
      assertStringIncludes(skill, '**Studio Utility** (`studio-utility`)');
      assertStringIncludes(skill, 'netscript ui:apply --preset <preset-id>');
      assertStringIncludes(skill, `MCP/local-doc slug: \`${DESIGN_GUIDANCE.themeGuideSlug}\``);
      for (const id of presets) {
        for (const file of ['DESIGN.md', 'SKILL.md']) {
          assertStringIncludes(skill, `\`.agents/skills/fresh-ui-theme-${id}/${file}\``);
        }
        assertFalse(
          await dependencies.fs.exists(join(root, `.agents/skills/fresh-ui-theme-${id}`)),
        );
      }
      assertEquals(
        await Deno.readTextFile(
          join(root, '.agents/skills/netscript-design/references/GUIDELINES.md'),
        ),
        guidelines,
      );
      assertStringIncludes(
        await Deno.readTextFile(join(root, 'AGENTS.md')),
        'Call the `netscript-design` skill',
      );
      if (host === 'claude') {
        assertStringIncludes(
          await Deno.readTextFile(join(root, '.claude/skills/repo-skills/SKILL.md')),
          'netscript-design',
        );
      }
      for (const id of themes) {
        for (const file of ['DESIGN.md', 'SKILL.md']) {
          assertStringIncludes(
            skill,
            `https://raw.githubusercontent.com/rickylabs/netscript/v${NETSCRIPT_RELEASE_VERSION}/docs/design-system/themes/${id}/${file}`,
          );
        }
      }
      const second = await initAgent({ projectRoot: root, host }, dependencies);
      assertEquals(second.changedFiles, [], `${host} init should remain idempotent`);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  }
});

Deno.test('agent init installs the consumer tool surface for every host', async () => {
  const root = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'all' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    for (
      const path of [
        'consumer-tools.json',
        'README.md',
        'release.json',
        'docs/docs-root.ts',
        'docs/snippet-extractor.ts',
        'run-deno-check.ts',
        'run-deno-lint.ts',
        'run-deno-doc-lint.ts',
        'validation/check-aspire-host-ports.ts',
        'quality/scan-code-quality.ts',
        'deps/outdated.ts',
        'deps/why.ts',
        'e2e/scaffold-e2e-test.ts',
      ]
    ) {
      assert(
        await new DenoAgentInitFileSystem().exists(
          join(root, '.llm', 'tools', path),
        ),
        `missing installed consumer tool file: ${path}`,
      );
    }

    const referenceFiles = [
      join(root, 'AGENTS.md'),
      ...Object.keys(EMBEDDED_SKILL_FILES)
        .filter((path) => path.endsWith('.md'))
        .map((path) => join(root, '.agents', 'skills', path)),
      join(root, '.llm', 'tools', 'README.md'),
    ];
    for (const referenceFile of referenceFiles) {
      if (!await new DenoAgentInitFileSystem().exists(referenceFile)) continue;
      const content = await Deno.readTextFile(referenceFile);
      for (const match of content.matchAll(/\.llm\/tools\/[A-Za-z0-9_./-]+/g)) {
        const relativePath = match[0].replace(/[.,;:)]+$/, '');
        assert(
          await new DenoAgentInitFileSystem().exists(join(root, relativePath)),
          `${referenceFile} names missing ${relativePath}`,
        );
      }
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('installed consumer tools resolve from the project when process CWD differs', async () => {
  const root = await Deno.makeTempDir();
  const foreignCwd = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'vscode' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const manifest = JSON.parse(
      await Deno.readTextFile(join(root, '.llm', 'tools', 'consumer-tools.json')),
    ) as { readonly schemaVersion: number; readonly tools: readonly { path: string }[] };
    assertEquals(manifest.schemaVersion, 2);
    for (const tool of manifest.tools) {
      const output = await new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--allow-read',
          '--allow-run',
          '--allow-env',
          '--allow-net',
          join(root, '.llm', 'tools', tool.path),
          '--help',
        ],
        cwd: foreignCwd,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(output.code, 0, `${tool.path} --help failed`);
    }
    const reportPath = join(root, 'consumer-smoke-plan.json');
    const smokeTool = manifest.tools.find((tool) => tool.path === 'e2e/scaffold-e2e-test.ts');
    assert(smokeTool);
    const smokeOutput = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-read',
        '--allow-write',
        '--allow-run',
        '--allow-env',
        '--allow-net',
        join(root, '.llm', 'tools', smokeTool.path),
        '--repo',
        root,
        '--dry-run',
        '--format',
        'json',
        '--report',
        reportPath,
      ],
      cwd: foreignCwd,
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      smokeOutput.code,
      0,
      `consumer scaffold smoke dry-run failed: ${new TextDecoder().decode(smokeOutput.stderr)} ${
        new TextDecoder().decode(smokeOutput.stdout)
      }`,
    );
    const report = JSON.parse(await Deno.readTextFile(reportPath)) as {
      readonly project: { readonly smokeRoot: string; readonly logFile: string };
    };
    assert(report.project.smokeRoot.startsWith(root));
    assert(report.project.logFile.startsWith(root));
    assertEquals([...(await Array.fromAsync(Deno.readDir(foreignCwd)))], []);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(foreignCwd, { recursive: true });
  }
});

Deno.test('agent init leaves the offline docs corpus absent unless requested', async () => {
  const root = await Deno.makeTempDir();
  let calls = 0;
  try {
    await initAgent({ projectRoot: root, host: 'vscode' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      docsGenerator: {
        generate: () => {
          calls += 1;
          return FIXTURE_DOCS_GENERATOR.generate(root);
        },
      },
    });
    assertEquals(calls, 0);
    assertFalse(await new DenoAgentInitFileSystem().exists(join(root, '.netscript', 'docs')));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('agent init --with-docs installs a path-closed local corpus', async () => {
  const root = await Deno.makeTempDir();
  try {
    const result = await initAgent({ projectRoot: root, host: 'claude', withDocs: true }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      docsGenerator: FIXTURE_DOCS_GENERATOR,
    });
    for (
      const path of [
        'llms.txt',
        'llms-full.txt',
        'pages/services-sdk/services/index.md',
        'deno-doc/config.txt',
        'MANIFEST.md',
      ]
    ) {
      assert(await new DenoAgentInitFileSystem().exists(join(root, '.netscript', 'docs', path)));
    }
    const docsRoot = join(root, '.netscript', 'docs');
    const claude = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    assertEquals(claude.mcpServers.netscript.args.slice(-2), ['--docs-root', docsRoot]);
    const agents = await Deno.readTextFile(join(root, 'AGENTS.md'));
    assertStringIncludes(agents, '.netscript/docs/llms.txt');
    const manifest = await Deno.readTextFile(join(root, '.netscript', 'docs', 'MANIFEST.md'));
    for (const match of manifest.matchAll(/\.netscript\/docs\/[A-Za-z0-9_./-]+/g)) {
      assert(await new DenoAgentInitFileSystem().exists(join(root, match[0])));
    }
    assert(
      result.messages.some((message) => message.includes('1 API packages / 2 export subpaths')),
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('generated project search_docs reaches its installed corpus after host restart', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, 'deno.json'), '{}\n');
    await initAgent({ projectRoot: root, host: 'claude', withDocs: true }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      docsGenerator: FIXTURE_DOCS_GENERATOR,
    });
    const claude = JSON.parse(await Deno.readTextFile(join(root, '.mcp.json')));
    const search = await callToolFromGeneratedHost(root, claude.mcpServers.netscript.args, {
      name: 'search_docs',
      arguments: { query: 'typed client for a service' },
    });
    const structured = search.result.structuredContent as {
      readonly matches: readonly { readonly slug: string }[];
    };
    assert(
      structured.matches.some((match) => match.slug === 'pages/services-sdk/services'),
      `installed corpus result missing: ${JSON.stringify(structured)}`,
    );
    const listed = await callToolFromGeneratedHost(root, claude.mcpServers.netscript.args, {
      name: 'list_docs',
      arguments: {},
    });
    assertEquals(listed.result.structuredContent, {
      count: 3,
      docs: [
        {
          slug: 'MANIFEST',
          title: 'MANIFEST',
          description: 'Start at `.netscript/docs/llms.txt`.',
        },
        {
          slug: 'llms',
          title: 'NetScript',
          description: '',
        },
        {
          slug: 'pages/services-sdk/services',
          title: 'Services',
          description: 'Build a typed client for a service using the generated contract.',
        },
      ],
      corpus: {
        kind: 'filesystem',
        root: join(root, '.netscript', 'docs'),
        documentCount: 3,
      },
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('agent init --with-docs gives Claude, VS Code, OpenCode, and Zed the same docs root', async () => {
  const vscodeRoot = await Deno.makeTempDir();
  const zedRoot = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await initAgent(
      { projectRoot: vscodeRoot, host: 'all', editor: 'vscode', withDocs: true },
      {
        fs,
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        docsGenerator: FIXTURE_DOCS_GENERATOR,
      },
    );
    const vscodeDocsRoot = join(vscodeRoot, '.netscript', 'docs');
    const claude = JSON.parse(await Deno.readTextFile(join(vscodeRoot, '.mcp.json')));
    const vscode = JSON.parse(await Deno.readTextFile(join(vscodeRoot, '.vscode', 'mcp.json')));
    assertEquals(claude.mcpServers.netscript.args.slice(-2), ['--docs-root', vscodeDocsRoot]);
    assertEquals(vscode.servers.netscript.args.slice(-2), ['--docs-root', vscodeDocsRoot]);
    const opencode = JSON.parse(await Deno.readTextFile(join(vscodeRoot, 'opencode.json')));
    assertEquals(opencode.mcp.netscript.command.slice(-2), ['--docs-root', vscodeDocsRoot]);

    await initAgent(
      { projectRoot: zedRoot, host: 'claude', editor: 'zed', withDocs: true },
      {
        fs,
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        docsGenerator: FIXTURE_DOCS_GENERATOR,
      },
    );
    const zedDocsRoot = join(zedRoot, '.netscript', 'docs');
    const zed = JSON.parse(await Deno.readTextFile(join(zedRoot, '.zed', 'settings.json')));
    assertEquals(zed.context_servers.netscript.args.slice(-2), ['--docs-root', zedDocsRoot]);
  } finally {
    await Deno.remove(vscodeRoot, { recursive: true });
    await Deno.remove(zedRoot, { recursive: true });
  }
});

Deno.test('offline docs failure occurs before any project write', async () => {
  const root = await Deno.makeTempDir();
  try {
    await assertRejects(
      () =>
        initAgent({ projectRoot: root, host: 'all', withDocs: true }, {
          fs: new DenoAgentInitFileSystem(),
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
          docsGenerator: { generate: () => Promise.reject(new Error('version mismatch')) },
        }),
      Error,
      'version mismatch',
    );
    assertEquals([...(await Array.fromAsync(Deno.readDir(root)))], []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#2007 agent init resolves the host from the invoking environment and prints the source', async () => {
  const fs = new DenoAgentInitFileSystem();
  const roots = await Promise.all([
    Deno.makeTempDir(),
    Deno.makeTempDir(),
    Deno.makeTempDir(),
    Deno.makeTempDir(),
  ]);
  const [vscodeRoot, claudeZedRoot, projectRoot, defaultRoot] = roots;
  try {
    const vscode = await initAgent({ projectRoot: vscodeRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      environment: { TERM_PROGRAM: 'vscode', VSCODE_PID: '42' },
    });
    assertEquals(vscode.hosts, ['vscode']);
    assertEquals(vscode.resolution.hosts.source, 'environment');
    assertStringIncludes(
      describeAgentInitResolution(vscode.resolution).join('\n'),
      'Agent hosts: vscode (from environment: TERM_PROGRAM=vscode).',
    );
    assert(await fs.exists(join(vscodeRoot, '.vscode/mcp.json')));
    assertFalse(await fs.exists(join(vscodeRoot, '.mcp.json')));

    const claudeZed = await initAgent({ projectRoot: claudeZedRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      environment: { CLAUDECODE: '1', ZED_TERM: 'true' },
    });
    assertEquals(claudeZed.hosts, ['claude']);
    assertEquals(describeAgentInitResolution(claudeZed.resolution), [
      'Agent hosts: claude (from environment: CLAUDECODE).',
      'Editor: zed (from environment: ZED_TERM).',
    ]);
    assert(await fs.exists(join(claudeZedRoot, '.mcp.json')));
    assert(await fs.exists(join(claudeZedRoot, '.zed/settings.json')));

    await Deno.mkdir(join(projectRoot, '.claude'));
    const project = await initAgent({ projectRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      environment: { OPENCODE: '1' },
    });
    assertEquals(project.hosts, ['claude']);
    assertEquals(
      describeAgentInitResolution(project.resolution)[0],
      'Agent hosts: claude (from project: .claude).',
    );
    assertFalse(await fs.exists(join(projectRoot, 'opencode.json')));

    const fallback = await initAgent({ projectRoot: defaultRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertEquals(fallback.hosts, ['claude']);
    assertEquals(
      describeAgentInitResolution(fallback.resolution)[0],
      'Agent hosts: claude (default: no flag, project marker, or environment signal).',
    );
  } finally {
    await Promise.all(roots.map((root) => Deno.remove(root, { recursive: true })));
  }
});

Deno.test('#2007 OpenCode host writes opencode.json and merges an existing one idempotently', async () => {
  const fs = new DenoAgentInitFileSystem();
  const freshRoot = await Deno.makeTempDir();
  const mergeRoot = await Deno.makeTempDir();
  try {
    const fresh = await initAgent({ projectRoot: freshRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      environment: { OPENCODE: '1' },
    });
    assertEquals(fresh.hosts, ['opencode']);
    assertEquals(
      describeAgentInitResolution(fresh.resolution)[0],
      'Agent hosts: opencode (from environment: OPENCODE).',
    );
    const config = JSON.parse(await Deno.readTextFile(join(freshRoot, 'opencode.json')));
    assertEquals(config.mcp.netscript.type, 'local');
    assertEquals(config.mcp.netscript.command, [
      'deno',
      'run',
      '--no-lock',
      '--minimum-dependency-age=0',
      '--config',
      join(freshRoot, 'deno.json'),
      '-A',
      `jsr:@netscript/cli@${NETSCRIPT_RELEASE_VERSION}`,
      'agent',
      'mcp',
      '--project-root',
      freshRoot,
    ]);
    assertEquals(config.mcp.aspire.command, ['aspire', 'agent', 'mcp']);
    assert(config.mcp.netscript.timeout > 5_000 && config.mcp.aspire.timeout > 5_000);
    assertEquals(config.lsp.deno.command, ['deno', 'lsp']);
    assertEquals(config.formatter.deno.command, ['deno', 'fmt', '$FILE']);
    assertFalse(await fs.exists(join(freshRoot, '.mcp.json')));
    assertFalse(await fs.exists(join(freshRoot, '.claude')));
    assert(await fs.exists(join(freshRoot, '.agents/skills/netscript/SKILL.md')));
    const rerun = await initAgent({ projectRoot: freshRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      environment: { OPENCODE: '1' },
    });
    assertEquals(rerun.changedFiles, []);

    await fs.writeText(
      join(mergeRoot, 'opencode.json'),
      '{"model":"local/model","mcp":{"other":{"type":"remote","url":"https://mcp.example.test"}}}\n',
    );
    const merged = await initAgent({ projectRoot: mergeRoot }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertEquals(merged.hosts, ['opencode']);
    assertEquals(merged.resolution.hosts.signals, [{ source: 'project', name: 'opencode.json' }]);
    const mergedConfig = JSON.parse(await Deno.readTextFile(join(mergeRoot, 'opencode.json')));
    assertEquals(mergedConfig.model, 'local/model');
    assertEquals(mergedConfig.mcp.other, { type: 'remote', url: 'https://mcp.example.test' });
    assertEquals(mergedConfig.mcp.netscript.command.at(-1), mergeRoot);
    assert(mergedConfig.lsp.deno);
    assertEquals(
      (await initAgent({ projectRoot: mergeRoot }, {
        fs,
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      })).changedFiles,
      [],
    );
  } finally {
    await Deno.remove(freshRoot, { recursive: true });
    await Deno.remove(mergeRoot, { recursive: true });
  }
});

Deno.test('#2007 OpenCode host merges a commented opencode.json with trailing commas', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await fs.writeText(
      join(root, 'opencode.json'),
      '// project settings\n{\n  "model": "local/model", // keep\n  "mcp": {},\n}\n',
    );
    const first = await initAgent({ projectRoot: root }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertEquals(first.hosts, ['opencode']);
    const text = await Deno.readTextFile(join(root, 'opencode.json'));
    assertStringIncludes(text, '// project settings');
    assertStringIncludes(text, '// keep');
    const config = parseJsonc(text);
    assertEquals(jsonAt(config, 'model'), 'local/model');
    assertEquals(jsonAt(config, 'mcp', 'netscript', 'command', '0'), 'deno');
    assertEquals(
      (await initAgent({ projectRoot: root }, {
        fs,
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      })).changedFiles,
      [],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#2007 OpenCode host refreshes a stale opencode.jsonc server so the effective command is current', async () => {
  const root = await Deno.makeTempDir();
  try {
    const fs = new DenoAgentInitFileSystem();
    await fs.writeText(
      join(root, 'opencode.json'),
      '{"mcp":{"netscript":{"type":"local","command":["deno","run","jsr:@netscript/cli@old"]}}}\n',
    );
    await fs.writeText(
      join(root, 'opencode.jsonc'),
      '// pinned by the team\n{\n  "mcp": {\n    "netscript": { "type": "local", "command": ["stale"], },\n  },\n}\n',
    );
    const result = await initAgent({ projectRoot: root }, {
      fs,
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    assertEquals(result.hosts, ['opencode']);
    const expected = [
      'deno',
      'run',
      '--no-lock',
      '--minimum-dependency-age=0',
      '--config',
      join(root, 'deno.json'),
      '-A',
      `jsr:@netscript/cli@${NETSCRIPT_RELEASE_VERSION}`,
      'agent',
      'mcp',
      '--project-root',
      root,
    ];
    const jsoncText = await Deno.readTextFile(join(root, 'opencode.jsonc'));
    assertStringIncludes(jsoncText, '// pinned by the team');
    const jsonc = parseJsonc(jsoncText);
    const json = parseJsonc(await Deno.readTextFile(join(root, 'opencode.json')));
    // OpenCode merges both project files; whichever wins, the effective command is current.
    assertEquals(jsonAt(jsonc, 'mcp', 'netscript', 'command'), expected);
    assertEquals(jsonAt(json, 'mcp', 'netscript', 'command'), expected);
    assertEquals(jsonAt(jsonc, 'lsp', 'deno', 'command'), ['deno', 'lsp']);
    assertEquals(jsonAt(json, 'lsp'), undefined);
    assertEquals(
      (await initAgent({ projectRoot: root }, {
        fs,
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      })).changedFiles,
      [],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#2007 OpenCode host honours lsp and formatter settings inherited from opencode.json', async () => {
  const fs = new DenoAgentInitFileSystem();
  const optOutRoot = await Deno.makeTempDir();
  const customRoot = await Deno.makeTempDir();
  const custom = {
    lsp: { deno: { command: ['deno', 'lsp', '--custom'] } },
    formatter: { deno: { command: ['deno', 'fmt', '--custom', '$FILE'] } },
  };
  try {
    for (
      const [root, json] of [
        [optOutRoot, '{"lsp":false,"formatter":false}\n'],
        [customRoot, `${JSON.stringify(custom)}\n`],
      ] as const
    ) {
      await fs.writeText(join(root, 'opencode.json'), json);
      await fs.writeText(join(root, 'opencode.jsonc'), '{ "model": "local/model" }\n');
      await initAgent({ projectRoot: root }, {
        fs,
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
      });
      const jsonc = parseJsonc(await Deno.readTextFile(join(root, 'opencode.jsonc')));
      // Nothing in opencode.jsonc may override the inherited choice.
      assertEquals(jsonAt(jsonc, 'lsp'), undefined);
      assertEquals(jsonAt(jsonc, 'formatter'), undefined);
      assertEquals(jsonAt(jsonc, 'model'), 'local/model');
      assertEquals(jsonAt(jsonc, 'mcp', 'netscript', 'command', '0'), 'deno');
      assertEquals(await Deno.readTextFile(join(root, 'opencode.json')), json);
      assertEquals(
        (await initAgent({ projectRoot: root }, {
          fs,
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        })).changedFiles,
        [],
      );
    }
  } finally {
    await Deno.remove(optOutRoot, { recursive: true });
    await Deno.remove(customRoot, { recursive: true });
  }
});

Deno.test('#2007 a malformed OpenCode config aborts before any project write', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, 'opencode.json'), '{ "mcp": ');
    await assertRejects(
      () =>
        initAgent({ projectRoot: root }, {
          fs: new DenoAgentInitFileSystem(),
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        }),
      Error,
      'is not valid JSONC',
    );
    assertEquals(
      (await Array.fromAsync(Deno.readDir(root))).map((entry) => entry.name),
      ['opencode.json'],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

function jsonAt(value: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (current, key) =>
      current !== null && typeof current === 'object' ? Reflect.get(current, key) : undefined,
    value,
  );
}

Deno.test('#2007 AGENTS.md states MCP as the default surface with the doctor-then-reinit recovery path', async () => {
  const root = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'opencode' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const section = markedAgentsSection(await Deno.readTextFile(join(root, 'AGENTS.md')));
    for (
      const expected of [
        'MCP is the default surface for NetScript work, not one option among several',
        'If no `netscript` MCP tools are listed, stop and recover before writing framework code',
        'call MCP `doctor`',
        'run `netscript plugin doctor` from the shell; there is no bare `netscript doctor`.',
        'Re-run `netscript agent init --host <host>` for your agent host (`claude`, `vscode`, or `opencode`)',
      ]
    ) {
      assertStringIncludes(section, expected);
    }
    assert(
      section.indexOf('`netscript plugin doctor`') <
        section.indexOf('`netscript agent init --host <host>`'),
      'recovery must run the doctor before re-running agent init',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('#2007 AGENTS.md addresses skills by registered name, never by SKILL.md path', async () => {
  const root = await Deno.makeTempDir();
  try {
    await initAgent({ projectRoot: root, host: 'claude' }, {
      fs: new DenoAgentInitFileSystem(),
      aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
    });
    const section = markedAgentsSection(await Deno.readTextFile(join(root, 'AGENTS.md')));
    assertFalse(section.includes('SKILL.md'), 'AGENTS.md routes a skill by its SKILL.md path');
    assertStringIncludes(
      section,
      'Call the skill by name and its body, with its bundled references, loads on demand',
    );
    const manifest = JSON.parse(EMBEDDED_SKILL_FILES['manifest.json']) as {
      readonly skills: readonly string[];
    };
    for (const skill of manifest.skills) {
      assertMatch(section, new RegExp(`[Cc]all the \`${skill}\` skill`));
    }
    for (const skill of RETIRED_ASPIRE_WORKFLOW_SKILLS) {
      assertFalse(section.includes(skill), `AGENTS.md must not advertise retired ${skill}`);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

function markedAgentsSection(agents: string): string {
  const start = agents.indexOf('<!-- netscript-agent:start -->');
  const end = agents.indexOf('<!-- netscript-agent:end -->');
  assert(start >= 0 && end > start, 'AGENTS.md has no marked NetScript section');
  return agents.slice(start, end);
}

async function listToolsAfterHostRestart(projectRoot: string): Promise<readonly string[]> {
  const cliPath = new URL('../../../../../bin/netscript.ts', import.meta.url).pathname;
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '-A',
      cliPath,
      'agent',
      'mcp',
      '--project-root',
      projectRoot,
      '--endpoint',
      'http://127.0.0.1:1',
    ],
    cwd: projectRoot,
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`,
  ));
  await writer.close();
  const output = await child.output();
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  const response = JSON.parse(new TextDecoder().decode(output.stdout)) as {
    readonly result: { readonly tools: readonly { readonly name: string }[] };
  };
  return response.result.tools.map((tool) => tool.name);
}

async function callToolFromGeneratedHost(
  projectRoot: string,
  generatedArgs: readonly string[],
  tool: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> },
): Promise<{ readonly result: { readonly structuredContent: unknown } }> {
  const cliPath = new URL('../../../../../bin/netscript.ts', import.meta.url).pathname;
  const args = [...generatedArgs];
  // Run the generated command against local workspace source while preserving its project/docs
  // arguments; a generated project's import map would otherwise resolve the published CLI.
  args[4] = new URL('../../../../../../../deno.json', import.meta.url).pathname;
  args[6] = cliPath;
  args.push('--endpoint', 'http://127.0.0.1:1');
  const child = new Deno.Command(Deno.execPath(), {
    args,
    cwd: projectRoot,
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(`${
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: tool,
    })
  }\n`));
  await writer.close();
  const output = await child.output();
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  return JSON.parse(new TextDecoder().decode(output.stdout));
}

function extractSkillReferences(markdown: string): ReadonlySet<string> {
  const references = new Set<string>();
  for (
    const match of markdown.matchAll(
      /\buse (?:the )?`?([a-z][a-z0-9-]+)`? skill\b/gi,
    )
  ) {
    references.add(match[1].toLowerCase());
  }
  for (
    const match of markdown.matchAll(
      /\(use (?:the )?`?([a-z][a-z0-9-]+)`?\)/gi,
    )
  ) {
    references.add(match[1].toLowerCase());
  }
  const lines = markdown.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (!/\|\s*(?:Skill|Go to)\s*\|/i.test(lines[index])) continue;
    for (
      let row = index + 2;
      row < lines.length && /^\s*\|/.test(lines[row]);
      row++
    ) {
      const target = lines[row].split('|').at(-2) ?? '';
      for (const match of target.matchAll(/`([a-z][a-z0-9-]+)`/gi)) {
        references.add(match[1].toLowerCase());
      }
    }
  }
  return references;
}

Deno.test('embedded consumer check runner is self-contained and rejects excluded generated files', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, 'deno.json'), '{"exclude":["generated/"]}\n');
    await Deno.mkdir(join(root, 'generated'));
    const target = join(root, 'generated', 'probe.ts');
    await Deno.writeTextFile(target, 'export const value: string = 1;\n');
    const runner = join(root, 'run-deno-check.ts');
    await Deno.writeTextFile(runner, EMBEDDED_AGENT_TOOL_FILES['run-deno-check.ts']);
    const run = () =>
      new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--allow-read',
          '--allow-run',
          runner,
          '--cwd',
          root,
          '--',
          Deno.execPath(),
          'check',
          target,
        ],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
    assertEquals((await run()).code, 2);
    await Deno.writeTextFile(join(root, 'deno.json'), '{}\n');
    const broken = await run();
    assertEquals(broken.code, 1);
    assertEquals(JSON.parse(new TextDecoder().decode(broken.stdout)).groups[0].code, 'TS2322');
    await Deno.writeTextFile(target, 'export const value: string = "valid";\n');
    assertEquals((await run()).code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('design guidance pins stable and canary installs to the invoking release', async () => {
  for (const releaseVersion of ['0.0.8', '0.0.9-canary.20261101.1']) {
    const root = await Deno.makeTempDir();
    try {
      const dependencies = {
        fs: new DenoAgentInitFileSystem(),
        aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
        releaseVersion,
      };
      await initAgent({ projectRoot: root, host: 'all' }, dependencies);
      const skill = await Deno.readTextFile(join(root, '.agents/skills/netscript-design/SKILL.md'));
      assertStringIncludes(skill, `/v${releaseVersion}/docs/design-system/themes/studio/DESIGN.md`);
      assertStringIncludes(
        skill,
        `/v${releaseVersion}/docs/site/web-layer/how-to/theme-your-app.md`,
      );
      assertStringIncludes(skill, `/tree/v${releaseVersion}/docs/design-system/`);
      assertFalse(skill.includes('/main/'));
      assertFalse(skill.includes('{{NETSCRIPT_RELEASE_REF}}'));
      assertEquals(
        await Deno.readTextFile(
          join(root, '.agents/skills/netscript-design/references/GUIDELINES.md'),
        ),
        EMBEDDED_SKILL_FILES['netscript-design/references/GUIDELINES.md'],
      );
      assertEquals(
        (await initAgent({ projectRoot: root, host: 'all' }, dependencies)).changedFiles,
        [],
      );
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  }
});

Deno.test('release materialization rejects missing or misplaced tokens before writing any project file', async () => {
  for (
    const [design, reference, message] of [
      ['Already rendered v0.0.8', 'Exact reference', 'missing its release-ref token'],
      [
        'Source {{NETSCRIPT_RELEASE_REF}}',
        'Wrong {{NETSCRIPT_RELEASE_REF}}',
        'Unexpected release-ref token',
      ],
    ]
  ) {
    const root = await Deno.makeTempDir();
    try {
      const paths = ['netscript-design/SKILL.md', 'netscript-design/references/GUIDELINES.md'];
      const files: Record<string, string> = {
        'manifest.json': JSON.stringify({ files: paths }),
        [paths[0]]: design,
        [paths[1]]: reference,
      };
      const hash = await sha256(paths.map((path) => `${path}\0${files[path]}`).join('\0'));
      await assertRejects(
        () =>
          initAgent({ projectRoot: root, host: 'vscode' }, {
            fs: new DenoAgentInitFileSystem(),
            aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
            bundle: { files, hash },
          }),
        Error,
        message,
      );
      assertEquals((await Array.fromAsync(Deno.readDir(root))).length, 0);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  }
});

Deno.test('release versions fail closed on noncanonical refs and metadata before installation', async () => {
  for (
    const releaseVersion of ['v0.0.8', '01.0.0', '0.0.8+build.1', '0.0.8/main', '0.0.8?ref=main']
  ) {
    const root = await Deno.makeTempDir();
    try {
      await assertRejects(() =>
        initAgent({ projectRoot: root, host: 'vscode' }, {
          fs: new DenoAgentInitFileSystem(),
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
          releaseVersion,
        }), Error);
      assertEquals((await Array.fromAsync(Deno.readDir(root))).length, 0);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  }
});

Deno.test('original design bundle hash is verified before attempting release materialization', async () => {
  const root = await Deno.makeTempDir();
  try {
    await assertRejects(
      () =>
        initAgent({ projectRoot: root, host: 'vscode' }, {
          fs: new DenoAgentInitFileSystem(),
          aspireAgentInitializer: SUCCESSFUL_ASPIRE_INITIALIZER,
          bundle: {
            files: {
              ...EMBEDDED_SKILL_FILES,
              'netscript-design/SKILL.md': 'Tampered without a token',
            },
            hash: 'incorrect-original-hash',
          },
        }),
      Error,
      'Skill bundle hash mismatch',
    );
    assertEquals((await Array.fromAsync(Deno.readDir(root))).length, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
