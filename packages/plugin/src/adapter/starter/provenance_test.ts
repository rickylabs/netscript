import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  createPluginAdapter,
  formatStarterWithProvenance,
  inspectStarterDrift,
  type NetScriptPlugin,
  parseStarterProvenance,
  resolveAppTargetPath,
  runInstallCommand,
  runPluginCliCommand,
  textArtifact,
  validateStarterProcedures,
} from '../mod.ts';
import { computeStarterBodySha256, STARTER_PROVENANCE_TAG } from './provenance.ts';
import { createTestContext, MemoryFileSystem } from '../test_fixtures.ts';

Deno.test('starter provenance header round-trips plugin, resource, version, and sha256', async () => {
  const body = 'export default function Page() { return null; }\n';
  const stamped = await formatStarterWithProvenance(body, {
    plugin: '@netscript/plugin-ai',
    resource: 'chat-route',
    version: '0.0.10',
  });

  assert(stamped.startsWith(`/*\n * ${STARTER_PROVENANCE_TAG}\n`));
  const parsed = parseStarterProvenance(stamped);
  assert(parsed !== null);
  assertEquals(parsed.provenance, {
    plugin: '@netscript/plugin-ai',
    resource: 'chat-route',
    version: '0.0.10',
    sha256: await computeStarterBodySha256(body),
  });
  assertEquals(parsed.body, body);
});

Deno.test('inspectStarterDrift recognises unedited starter as clean and local edits as drifted', async () => {
  const body = 'export const greeting = "hello";\n';
  const stamped = await formatStarterWithProvenance(body, {
    plugin: '@netscript/plugin-ai',
    resource: 'chat-route',
    version: '0.0.10',
  });

  const clean = await inspectStarterDrift(stamped);
  assertEquals(clean.status, 'clean');

  const edited = stamped.replace('hello', 'custom');
  const drifted = await inspectStarterDrift(edited, stamped);
  assertEquals(drifted.status, 'drifted');
  if (drifted.status === 'drifted') {
    assertEquals(drifted.reason, 'local-edit');
    assertEquals(drifted.provenance?.resource, 'chat-route');
  }

  const unmanaged = await inspectStarterDrift('export const manual = true;\n', stamped);
  assertEquals(unmanaged.status, 'drifted');
  if (unmanaged.status === 'drifted') {
    assertEquals(unmanaged.reason, 'missing-provenance');
  }
});

Deno.test('starter provenance normalizes CRLF and UTF-8 BOM and rejects comment-close tokens', async () => {
  const body = "export default function X() {\n  return <div class='a'>hi</div>;\n}\n";
  const stamped = await formatStarterWithProvenance(body, {
    plugin: '@netscript/plugin-ai',
    resource: 'chat-route',
    version: '0.0.10',
  });

  // Whole-file CRLF and UTF-8 BOM checkouts remain clean against both self and LF expected output.
  const crlf = stamped.replaceAll('\n', '\r\n');
  assertEquals((await inspectStarterDrift(crlf)).status, 'clean');
  assertEquals((await inspectStarterDrift(crlf, stamped)).status, 'clean');

  const bom = `\uFEFF${stamped}`;
  assertEquals((await inspectStarterDrift(bom)).status, 'clean');
  assertEquals((await inspectStarterDrift(bom, stamped)).status, 'clean');

  const bomCrlf = `\uFEFF${crlf}`;
  assertEquals((await inspectStarterDrift(bomCrlf, stamped)).status, 'clean');

  // Comment-close sequences in metadata are refused at format time and rejected at parse time.
  await assertRejects(
    () =>
      formatStarterWithProvenance(body, {
        plugin: '@netscript/plugin-ai',
        resource: 'chat-route',
        version: '1*/ alert(1) /*',
      }),
    TypeError,
    'comment-close',
  );
  const forged = stamped.replace('version: 0.0.10', 'version: 1*/ alert(1) /*');
  assertEquals(parseStarterProvenance(forged), null);
});

Deno.test('createPluginAdapter().toCli() ignores unhardened --app flags', async () => {
  const seenTargets: unknown[] = [];
  const plugin: NetScriptPlugin = {
    name: '@example/plugin-ai',
    kind: 'ai',
    displayName: 'AI',
    info: { version: '1.0.0', versionSource: 'package' },
    exposedProcedures: ['chat'],
    install: {
      dependencySpecifier: 'jsr:@example/plugin-ai@1.0.0',
      starterResources: [],
    },
    resources: [{
      name: 'chat-route',
      target: 'frontend',
      requiredProcedures: ['chat'],
      defaultInput: {},
      scaffolder: {
        name: 'chat-route',
        emit(_input, context) {
          seenTargets.push(context?.target);
          return [textArtifact('ai/routes/chat.tsx', 'export default null;\n')];
        },
      },
    }],
  };

  const cli = createPluginAdapter(plugin).toCli();
  const result = await cli({
    command: 'add',
    values: ['chat-route'],
    flags: { app: '../../escape', dryRun: true },
  });
  assertEquals(result.code, 0);
  assert(seenTargets.length > 0);
  assert(seenTargets.every((target) => target === undefined));
});

Deno.test('resolveAppTargetPath normalizes app targets and rejects traversal or absolute paths', () => {
  assertEquals(
    resolveAppTargetPath({ app: '.', framework: 'fresh' }, 'routes/chat.tsx'),
    'routes/chat.tsx',
  );
  assertEquals(
    resolveAppTargetPath({ app: './apps/web/', framework: 'fresh' }, './routes/chat.tsx'),
    'apps/web/routes/chat.tsx',
  );
  assertThrows(
    () => resolveAppTargetPath({ app: '../outside', framework: 'fresh' }, 'routes/chat.tsx'),
    TypeError,
  );
  assertThrows(
    () => resolveAppTargetPath({ app: 'apps/web', framework: 'fresh' }, '../escape.tsx'),
    TypeError,
  );
  assertThrows(
    () => resolveAppTargetPath({ app: '/etc', framework: 'fresh' }, 'routes/chat.tsx'),
    TypeError,
  );
});

Deno.test('validateStarterProcedures accepts exposed procedures and refuses fabricated surface', () => {
  const ok = validateStarterProcedures({
    pluginName: '@netscript/plugin-ai',
    pluginKind: 'ai',
    resourceName: 'chat-route',
    requiredProcedures: ['chat', 'ai.models'],
    exposedProcedures: ['describe', 'chat', 'models'],
    artifacts: [textArtifact('routes/chat.tsx', "fetch('/api/plugins/ai/chat')")],
  });
  assertEquals(ok, { ok: true });

  const refusedDeclared = validateStarterProcedures({
    pluginName: '@netscript/plugin-ai',
    pluginKind: 'ai',
    resourceName: 'chat-route',
    requiredProcedures: ['chat', 'listOrgs'],
    exposedProcedures: ['describe', 'chat', 'models'],
  });
  assertEquals(refusedDeclared.ok, false);
  if (!refusedDeclared.ok) {
    assertEquals(refusedDeclared.fabricatedProcedures, ['listOrgs']);
  }

  const refusedInBody = validateStarterProcedures({
    pluginName: '@netscript/plugin-ai',
    pluginKind: 'ai',
    resourceName: 'chat-route',
    exposedProcedures: ['describe', 'chat'],
    artifacts: [textArtifact('routes/chat.tsx', "fetch('/api/plugins/ai/inventedRoute')")],
  });
  assertEquals(refusedInBody.ok, false);
  if (!refusedInBody.ok) {
    assertEquals(refusedInBody.fabricatedProcedures, ['inventedRoute']);
  }
});

Deno.test('runInstallCommand stamps frontend starters, preserves local edits, and refuses fabricated procedures', async () => {
  const starterScaffolder = {
    name: 'chat-route',
    emit(
      _input: Record<string, never>,
      context?: { readonly target?: { readonly app: string; readonly framework: 'fresh' } },
    ) {
      const path = context?.target
        ? resolveAppTargetPath(context.target, 'routes/chat.tsx')
        : 'ai/routes/chat.tsx';
      return [textArtifact(path, 'export default function Chat() { return null; }\n')];
    },
  };
  const plugin: NetScriptPlugin = {
    name: '@example/plugin-ai',
    kind: 'ai',
    displayName: 'AI',
    info: { version: '1.2.3', versionSource: 'package' },
    exposedProcedures: ['chat', 'models'],
    install: {
      dependencySpecifier: 'jsr:@example/plugin-ai@1.2.3',
      starterResources: [{
        scaffolder: starterScaffolder,
        input: {},
        target: 'frontend',
        requiredProcedures: ['chat'],
      }],
    },
    resources: [{
      name: 'chat-route',
      target: 'frontend',
      requiredProcedures: ['chat'],
      scaffolder: starterScaffolder,
      defaultInput: {},
    }],
  };

  const fs = new MemoryFileSystem();
  const target = { app: 'apps/web', framework: 'fresh' as const };
  const first = await runInstallCommand({
    plugin,
    context: { ...createTestContext(fs), target },
  });
  assertEquals(first.status, 'applied');
  assertEquals(first.createdFiles, ['apps/web/routes/chat.tsx']);
  const landed = fs.files.get('/workspace/apps/web/routes/chat.tsx');
  assert(landed);
  const parsed = parseStarterProvenance(landed);
  assertEquals(parsed?.provenance.plugin, '@example/plugin-ai');
  assertEquals(parsed?.provenance.resource, 'chat-route');
  assertEquals(parsed?.provenance.version, '1.2.3');

  // Re-running on unedited file recognises clean state without rewriting.
  const second = await runPluginCliCommand({
    plugin,
    args: { command: 'add', values: ['chat-route'] },
    context: { ...createTestContext(fs), target },
  });
  assertEquals(second.code, 0);
  assertEquals(fs.files.get('/workspace/apps/web/routes/chat.tsx'), landed);

  // Editing the starter causes drift to be reported without overwriting.
  const edited = `${landed}// custom user edit\n`;
  fs.files.set('/workspace/apps/web/routes/chat.tsx', edited);
  const third = await runInstallCommand({
    plugin,
    context: { ...createTestContext(fs), target },
  });
  assertEquals(third.driftedFiles, ['apps/web/routes/chat.tsx']);
  assertEquals(fs.files.get('/workspace/apps/web/routes/chat.tsx'), edited);

  // A starter declaring an unexposed procedure is refused before writing anything.
  const fabricatedFs = new MemoryFileSystem();
  const fabricatedPlugin: NetScriptPlugin = {
    ...plugin,
    install: {
      ...plugin.install,
      starterResources: [{
        scaffolder: starterScaffolder,
        input: {},
        target: 'frontend',
        requiredProcedures: ['unexposedProcedure'],
      }],
    },
  };
  await assertRejects(
    () =>
      runInstallCommand({
        plugin: fabricatedPlugin,
        context: { ...createTestContext(fabricatedFs), target },
      }),
    Error,
    'unexposedProcedure',
  );
  assertEquals(fabricatedFs.files.size, 0);
});
