import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';

import { publishMemberDryRun, publishWorkspace } from './publish-workspace.ts';

Deno.test('publish dry-run isolates catalog and Deno manifest rewrites in a throwaway workspace', async () => {
  const sourceRoot = await Deno.makeTempDir({ prefix: 'netscript-publish-source-' });
  try {
    await writeFixture(sourceRoot, '1.2.3+build-1');
    await Deno.writeTextFile(
      `${sourceRoot}/packages/service/package.json`,
      `${JSON.stringify({ dependencies: { '@orpc/server': 'catalog:' } }, null, 2)}\n`,
    );
    const servicePath = `${sourceRoot}/packages/service/deno.json`;
    const servicePkgPath = `${sourceRoot}/packages/service/package.json`;
    const mcpPath = `${sourceRoot}/packages/mcp/deno.json`;
    const lockPath = `${sourceRoot}/deno.lock`;
    const rootBefore = await Deno.readTextFile(`${sourceRoot}/deno.json`);
    const before = await readFiles([servicePath, servicePkgPath, mcpPath, lockPath]);

    await publishWorkspace({
      mode: 'dry-run',
      root: sourceRoot,
      commandRunner: async ({ args, cwd }) => {
        assertEquals(args, ['publish', '--allow-dirty', '--dry-run']);

        assertEquals(await Deno.readTextFile(`${cwd}/deno.json`), rootBefore);
        const materializedService = await Deno.readTextFile(
          `${cwd}/packages/service/deno.json`,
        );
        assertStringIncludes(materializedService, '"zod": "npm:zod@^4.4.3"');
        assertStringIncludes(materializedService, '"@orpc/server": "npm:@orpc/server@^1.16.6"');

        const mcpConfig = JSON.parse(
          await Deno.readTextFile(`${cwd}/packages/mcp/deno.json`),
        ) as Record<string, unknown>;
        mcpConfig.publish = ['deno.json', 'mod.ts', 'expanded-by-deno.ts'];
        await Deno.writeTextFile(
          `${cwd}/packages/mcp/deno.json`,
          `${JSON.stringify(mcpConfig, null, 2)}\n`,
        );
        await Deno.writeTextFile(`${cwd}/deno.lock`, 'mutated by dry-run');
        assertEquals(cwd.startsWith(sourceRoot), false);

        return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() };
      },
    });

    assertEquals(await readFiles([servicePath, servicePkgPath, mcpPath, lockPath]), before);
  } finally {
    await Deno.remove(sourceRoot, { recursive: true });
  }
});

Deno.test('prerelease dry-run pins bare sibling imports in the staged root only', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-prerelease-' });
  const version = '0.0.12-canary.7';
  const oauth = '@netscript/auth-kv-oauth';
  const auth = '@netscript/plugin-auth-core';
  const cli = '@netscript/cli';
  const imports = { helper: './helper.ts' };
  const workspace = ['packages/*', 'plugins/*'];
  const config = { version, workspace, publish: false, catalog: {}, imports };
  const source = [
    `import { provider } from '${oauth}/providers';`,
    `import type { Status } from '${auth}/sdk';`,
    `export type { Status } from '${auth}/sdk';`,
    `export { provider } from '${oauth}';`,
    'export const name: Status = provider;',
    `export const load = async (): Promise<string> => (await import('${auth}')).id;`,
    '',
  ].join('\n');
  const providers = { '.': './mod.ts', './providers': './mod.ts' };
  const sdk = { '.': './mod.ts', './sdk': './mod.ts' };
  const members = [
    ['packages/cli', cli, './mod.ts', source],
    ['packages/oauth', oauth, providers, "export const provider: string = 'oauth';"],
    ['plugins/auth', auth, sdk, "export type Status = string; export const id: string = 'auth';"],
  ] as const;
  try {
    await Deno.writeTextFile(`${root}/deno.json`, JSON.stringify(config));
    for (const [path, name, exports, code] of members) {
      await Deno.mkdir(`${root}/${path}`, { recursive: true });
      await Deno.writeTextFile(
        `${root}/${path}/deno.json`,
        JSON.stringify({ name, version, exports, license: 'MIT' }),
      );
      await Deno.writeTextFile(`${root}/${path}/mod.ts`, code);
    }
    const exact = {
      ...imports,
      [cli]: `jsr:${cli}@${version}`,
      [oauth]: `jsr:${oauth}@${version}`,
      [auth]: `jsr:${auth}@${version}`,
    };
    await publishWorkspace({
      mode: 'dry-run',
      root,
      commandRunner: async ({ args, cwd }) => {
        assertEquals(args, ['publish', '--allow-dirty', '--dry-run']);
        assertEquals(JSON.parse(await Deno.readTextFile(`${cwd}/deno.json`)), {
          ...config,
          imports: exact,
        });
        for (const [path] of members) {
          const manifest = JSON.parse(await Deno.readTextFile(`${cwd}/${path}/deno.json`));
          assertEquals(manifest.imports, undefined);
        }
        assertEquals(await Deno.readTextFile(`${cwd}/packages/cli/mod.ts`), source);

        // Deno reports the size after rewriting imports. Each fallback caret adds one byte.
        const result = await new Deno.Command(Deno.execPath(), {
          args: [...args, '--no-npm', '--no-remote'],
          cwd,
          env: { NO_COLOR: '1' },
        }).output();
        const output = new TextDecoder().decode(result.stderr);
        assertEquals(result.code, 0, output);
        const emitted = source.replaceAll(oauth, exact[oauth]).replaceAll(auth, exact[auth]);
        const bytes = new TextEncoder().encode(emitted).byteLength;
        assertStringIncludes(output, `/cli/mod.ts (${bytes}B)`);
        return result;
      },
    });
    await publishMemberDryRun(root, 'packages/cli', async ({ cwd }) => {
      assertEquals(JSON.parse(await Deno.readTextFile(`${cwd}/../../deno.json`)).imports, exact);
      return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() };
    });
    assertEquals(await Deno.readTextFile(`${root}/deno.json`), JSON.stringify(config));

    const conflicting = { ...config, imports: { [auth]: `jsr:${auth}@^${version}` } };
    await Deno.writeTextFile(`${root}/deno.json`, JSON.stringify(conflicting));
    await assertRejects(
      () => publishWorkspace({ mode: 'dry-run', root, commandRunner: unexpectedPublish }),
      Error,
      `imports "${auth}" must resolve to ${exact[auth]}`,
    );
    assertEquals(await Deno.readTextFile(`${root}/deno.json`), JSON.stringify(conflicting));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('prerelease dry-run rejects a symlinked root before writing pins', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-prerelease-symlink-' });
  try {
    await writeFixture(root, '1.2.3-rc.1');
    const target = `${root}/target.json`;
    await Deno.rename(`${root}/deno.json`, target);
    await Deno.symlink(target, `${root}/deno.json`);
    const before = await Deno.readTextFile(target);
    await assertRejects(
      () => publishWorkspace({ mode: 'dry-run', root, commandRunner: unexpectedPublish }),
      Error,
      'Publish manifest must be a regular file',
    );
    assertEquals(await Deno.readTextFile(target), before);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

function unexpectedPublish(): never {
  throw new Error('publisher must not run for an invalid manifest');
}

Deno.test('package dry-run isolates MCP publish array rewrites', async () => {
  const sourceRoot = await Deno.makeTempDir({ prefix: 'netscript-publish-member-source-' });
  try {
    await writeFixture(sourceRoot);
    const mcpPath = `${sourceRoot}/packages/mcp/deno.json`;
    const lockPath = `${sourceRoot}/deno.lock`;
    const before = await readFiles([mcpPath, lockPath]);

    await publishMemberDryRun(sourceRoot, 'packages/mcp', async ({ args, cwd }) => {
      assertEquals(args, ['publish', '--allow-dirty', '--dry-run']);
      const mcpConfig = JSON.parse(await Deno.readTextFile(`${cwd}/deno.json`)) as Record<
        string,
        unknown
      >;
      mcpConfig.publish = ['deno.json', 'mod.ts', 'expanded-by-deno.ts'];
      await Deno.writeTextFile(`${cwd}/deno.json`, `${JSON.stringify(mcpConfig, null, 2)}\n`);
      await Deno.writeTextFile(`${cwd}/../../deno.lock`, 'mutated by package dry-run');
      assertEquals(cwd.startsWith(sourceRoot), false);
      return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() };
    });

    assertEquals(await readFiles([mcpPath, lockPath]), before);
  } finally {
    await Deno.remove(sourceRoot, { recursive: true });
  }
});

for (const mode of ['publish', 'preflight'] as const) {
  Deno.test(`interrupted ${mode} cannot materialize catalog imports in the source tree`, async () => {
    const sourceRoot = await Deno.makeTempDir({ prefix: `netscript-${mode}-interrupt-source-` });
    const handshakeRoot = await Deno.makeTempDir({
      prefix: `netscript-${mode}-interrupt-handshake-`,
    });
    const handshakePath = `${handshakeRoot}/ready.json`;
    let publishRoot: string | undefined;

    try {
      await writeFixture(sourceRoot);
      await initializeGitFixture(sourceRoot);

      const servicePath = `${sourceRoot}/packages/service/deno.json`;
      const lockPath = `${sourceRoot}/deno.lock`;
      const lockBefore = await Deno.readTextFile(lockPath);
      const helper = new URL('./tests/fixtures/publish-interrupt-helper.ts', import.meta.url);
      const child = new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--allow-read',
          '--allow-write',
          '--allow-run',
          helper.pathname,
          mode,
          sourceRoot,
          handshakePath,
        ],
        stdout: 'inherit',
        stderr: 'inherit',
      }).spawn();

      const handshake = await waitForHandshake(handshakePath, child);
      publishRoot = handshake.cwd;
      child.kill('SIGKILL');
      const status = await child.status;
      const sourceStatus = await gitOutput(sourceRoot, ['status', '--porcelain']);
      const sourceManifest = await Deno.readTextFile(servicePath);
      const lockAfter = await Deno.readTextFile(lockPath);
      const sourceHasCatalog = sourceManifest.includes('"zod": "catalog:"');
      const stageHasMaterializedCatalog = handshake.serviceManifest.includes(
        '"zod": "npm:zod@^4.4.3"',
      );
      const stageOutsideSource = !isPathInside(sourceRoot, handshake.cwd);

      assertEquals(status.success, false, 'the helper must be terminated by SIGKILL');
      assertEquals(
        sourceStatus,
        '',
        `${mode} left tracked source files dirty after SIGKILL`,
      );
      assertEquals(sourceHasCatalog, true);
      assertEquals(lockAfter, lockBefore);
      assertEquals(stageHasMaterializedCatalog, true);
      assertEquals(stageOutsideSource, true);
      assertEquals(handshake.args, expectedPublishArgs(mode));
      console.log(JSON.stringify({
        mode,
        signal: 'SIGKILL',
        sourceStatus,
        sourceHasCatalog,
        lockUnchanged: lockAfter === lockBefore,
        stageHasMaterializedCatalog,
        stageOutsideSource,
        publisherArgs: handshake.args,
      }));
    } finally {
      if (publishRoot && !isPathInside(sourceRoot, publishRoot)) {
        await removeFixtureWorktree(sourceRoot, publishRoot);
      }
      await Deno.remove(sourceRoot, { recursive: true });
      await Deno.remove(handshakeRoot, { recursive: true });
    }
  });
}

Deno.test('real publish rejects a symlinked member manifest before materialization', async () => {
  const sourceRoot = await Deno.makeTempDir({ prefix: 'netscript-publish-symlink-source-' });
  const targetRoot = await Deno.makeTempDir({ prefix: 'netscript-publish-symlink-target-' });
  const targetPath = `${targetRoot}/service-deno.json`;
  const targetSource = `${
    JSON.stringify(
      {
        name: '@netscript/service',
        imports: { zod: 'catalog:' },
        exports: './mod.ts',
      },
      null,
      2,
    )
  }\n`;

  try {
    await Deno.mkdir(`${sourceRoot}/packages/service`, { recursive: true });
    await Deno.mkdir(`${sourceRoot}/plugins`, { recursive: true });
    await Deno.writeTextFile(
      `${sourceRoot}/deno.json`,
      `${JSON.stringify({ catalog: { zod: '^4.4.3' } }, null, 2)}\n`,
    );
    await Deno.writeTextFile(`${sourceRoot}/deno.lock`, '{\n  "version": "5"\n}\n');
    await Deno.writeTextFile(
      `${sourceRoot}/packages/service/mod.ts`,
      'export const service = true;\n',
    );
    await Deno.writeTextFile(`${sourceRoot}/plugins/.gitkeep`, '');
    await Deno.writeTextFile(targetPath, targetSource);
    await Deno.symlink(targetPath, `${sourceRoot}/packages/service/deno.json`);
    await initializeGitRepository(sourceRoot, [
      'deno.json',
      'deno.lock',
      'packages/service/deno.json',
      'packages/service/mod.ts',
      'plugins/.gitkeep',
    ]);

    await assertRejects(
      () =>
        publishWorkspace({
          mode: 'publish',
          root: sourceRoot,
          commandRunner: unexpectedPublish,
        }),
      Error,
      'Publish manifest must be a regular file',
    );
    assertEquals(await Deno.readTextFile(targetPath), targetSource);
    assertEquals(await gitOutput(sourceRoot, ['status', '--porcelain']), '');
  } finally {
    await Deno.remove(sourceRoot, { recursive: true });
    await Deno.remove(targetRoot, { recursive: true });
  }
});

Deno.test('local-registry emitted-requirement test: post-unfurl uploaded tarballs pin every @netscript/* prerelease edge with zero ^ or ~ ranges', async () => {
  const sourceRoot = await Deno.makeTempDir({ prefix: 'netscript-local-jsr-' });
  const version = '0.1.0-alpha.1';
  const uploadedTarballs = new Map<string, Uint8Array>();

  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
    const url = new URL(req.url);
    const pkgMatch = /^\/api\/scopes\/([^/]+)\/packages\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && pkgMatch) {
      return Response.json({ scope: pkgMatch[1], name: pkgMatch[2] });
    }
    const match = /^\/api\/scopes\/([^/]+)\/packages\/([^/]+)\/versions\/([^/]+)$/.exec(
      url.pathname,
    );
    if (req.method === 'GET' && match) {
      return new Response('Not Found', { status: 404 });
    }
    if (req.method === 'POST' && match) {
      const pkg = `@${match[1]}/${match[2]}`;
      const body = new Uint8Array(await req.arrayBuffer());
      uploadedTarballs.set(pkg, body);
      return Response.json({
        id: `task-${match[2]}`,
        status: 'success',
        packageScope: match[1],
        packageName: match[2],
        packageVersion: match[3],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/publishing_tasks/')) {
      const name = url.pathname.slice('/api/publishing_tasks/task-'.length);
      return Response.json({
        id: `task-${name}`,
        status: 'success',
        packageScope: 'netscript',
        packageName: name,
        packageVersion: version,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    return new Response('Not Found', { status: 404 });
  });

  try {
    const { port } = server.addr;
    const registryUrl = `http://127.0.0.1:${port}`;
    await Deno.mkdir(`${sourceRoot}/packages/mcp`, { recursive: true });
    await Deno.mkdir(`${sourceRoot}/packages/cli`, { recursive: true });
    await Deno.mkdir(`${sourceRoot}/plugins`, { recursive: true });
    await Deno.writeTextFile(`${sourceRoot}/plugins/.gitkeep`, '');
    await Deno.writeTextFile(
      `${sourceRoot}/deno.json`,
      `${
        JSON.stringify(
          { version, workspace: ['packages/*', 'plugins/*'], publish: false, catalog: {} },
          null,
          2,
        )
      }\n`,
    );
    await Deno.writeTextFile(`${sourceRoot}/deno.lock`, '{\n  "version": "5"\n}\n');
    await Deno.writeTextFile(
      `${sourceRoot}/packages/mcp/deno.json`,
      `${
        JSON.stringify(
          {
            name: '@netscript/mcp',
            version,
            license: 'Apache-2.0',
            exports: { '.': './mod.ts', './docs': './docs.ts' },
          },
          null,
          2,
        )
      }\n`,
    );
    await Deno.writeTextFile(
      `${sourceRoot}/packages/mcp/mod.ts`,
      'export type McpInfo = { readonly name: string };\nexport const mcpName: string = "mcp";\n',
    );
    await Deno.writeTextFile(
      `${sourceRoot}/packages/mcp/docs.ts`,
      'export const docsReady: boolean = true;\n',
    );
    await Deno.writeTextFile(
      `${sourceRoot}/packages/cli/deno.json`,
      `${
        JSON.stringify(
          {
            name: '@netscript/cli',
            version,
            license: 'Apache-2.0',
            exports: './mod.ts',
          },
          null,
          2,
        )
      }\n`,
    );
    await Deno.writeTextFile(
      `${sourceRoot}/packages/cli/mod.ts`,
      [
        "import { mcpName } from '@netscript/mcp';",
        "import type { McpInfo } from '@netscript/mcp';",
        "import { docsReady } from '@netscript/mcp/docs';",
        "export { docsReady } from '@netscript/mcp/docs';",
        'export const info: McpInfo = { name: `${mcpName}:${String(docsReady)}` };',
        "export const loadDynamic = async (): Promise<string> => (await import('@netscript/mcp')).mcpName;",
        '',
      ].join('\n'),
    );
    await initializeGitRepository(sourceRoot, [
      'deno.json',
      'deno.lock',
      'packages/mcp/deno.json',
      'packages/mcp/mod.ts',
      'packages/mcp/docs.ts',
      'packages/cli/deno.json',
      'packages/cli/mod.ts',
      'plugins/.gitkeep',
    ]);

    await publishWorkspace({
      mode: 'publish',
      root: sourceRoot,
      commandRunner: async ({ args, cwd }) => {
        const result = await new Deno.Command(Deno.execPath(), {
          args: [...args, '--no-provenance', '--token', 'local-test-token'],
          cwd,
          env: { JSR_URL: registryUrl, NO_COLOR: '1' },
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        return { code: result.code, stdout: result.stdout, stderr: result.stderr };
      },
    });

    const cliTarball = uploadedTarballs.get('@netscript/cli');
    assertEquals(cliTarball !== undefined, true, 'Expected @netscript/cli tarball upload');
    const files = await extractGzipTarTextFiles(cliTarball!);
    const emittedMod = files.get('mod.ts') ?? files.get('./mod.ts');
    assertEquals(typeof emittedMod, 'string', `Expected mod.ts in tarball: ${[...files.keys()]}`);

    const jsrSpecifiers = [...emittedMod!.matchAll(/jsr:@netscript\/[^\s'"]+/g)].map((m) => m[0]);
    assertEquals(
      jsrSpecifiers.length >= 4,
      true,
      `Expected emitted jsr specifiers, got: ${emittedMod}`,
    );
    for (const specifier of jsrSpecifiers) {
      assertEquals(
        specifier.includes('^') || specifier.includes('~'),
        false,
        `Emitted JSR requirement must not contain caret or tilde range: ${specifier}`,
      );
      assertStringIncludes(specifier, `@${version}`);
    }
    assertEquals(await gitOutput(sourceRoot, ['status', '--porcelain']), '');
  } finally {
    await server.shutdown();
    await Deno.remove(sourceRoot, { recursive: true });
  }
});

async function extractGzipTarTextFiles(gzipBytes: Uint8Array): Promise<Map<string, string>> {
  const decompressed = new Uint8Array(
    await new Response(
      new Blob([new Uint8Array(gzipBytes)]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer(),
  );
  const decoder = new TextDecoder();
  const files = new Map<string, string>();
  let offset = 0;
  while (offset + 512 <= decompressed.byteLength) {
    const header = decompressed.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const rawName = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/, '');
    const rawSize = decoder.decode(header.subarray(124, 136)).replace(/\0.*$/, '').trim();
    const size = rawSize ? Number.parseInt(rawSize, 8) : 0;
    offset += 512;
    if (rawName && size > 0 && offset + size <= decompressed.byteLength) {
      files.set(rawName, decoder.decode(decompressed.subarray(offset, offset + size)));
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

async function writeFixture(root: string, version = '1.2.3'): Promise<void> {
  await Deno.mkdir(`${root}/packages/service`, { recursive: true });
  await Deno.mkdir(`${root}/packages/mcp`, { recursive: true });
  await Deno.mkdir(`${root}/plugins`, { recursive: true });
  await Deno.writeTextFile(`${root}/plugins/.gitkeep`, '');
  await Deno.writeTextFile(
    `${root}/deno.json`,
    `${
      JSON.stringify(
        { version, catalog: { '@orpc/server': '^1.16.6', zod: '^4.4.3' } },
        null,
        2,
      )
    }\n`,
  );
  await Deno.writeTextFile(`${root}/deno.lock`, '{\n  "version": "5"\n}\n');
  await Deno.writeTextFile(
    `${root}/packages/service/deno.json`,
    `${
      JSON.stringify(
        {
          name: '@netscript/service',
          imports: { zod: 'catalog:' },
          exports: './mod.ts',
        },
        null,
        2,
      )
    }\n`,
  );
  await Deno.writeTextFile(`${root}/packages/service/mod.ts`, 'export const service = true;\n');
  await Deno.writeTextFile(
    `${root}/packages/mcp/deno.json`,
    `${
      JSON.stringify(
        {
          name: '@netscript/mcp',
          publish: ['deno.json', 'mod.ts'],
          exports: './mod.ts',
        },
        null,
        2,
      )
    }\n`,
  );
  await Deno.writeTextFile(`${root}/packages/mcp/mod.ts`, 'export const mcp = true;\n');
}

async function readFiles(paths: readonly string[]): Promise<readonly string[]> {
  return await Promise.all(paths.map((path) => Deno.readTextFile(path)));
}

interface InterruptHandshake {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly serviceManifest: string;
}

async function initializeGitFixture(root: string): Promise<void> {
  await initializeGitRepository(root, [
    'deno.json',
    'deno.lock',
    'packages/service/deno.json',
    'packages/service/mod.ts',
    'packages/mcp/deno.json',
    'packages/mcp/mod.ts',
    'plugins/.gitkeep',
  ]);
}

async function initializeGitRepository(root: string, paths: readonly string[]): Promise<void> {
  await runGit(root, ['init', '--quiet']);
  await runGit(root, ['config', 'user.name', 'NetScript test']);
  await runGit(root, ['config', 'user.email', 'netscript-test@example.invalid']);
  await runGit(root, ['add', ...paths]);
  await runGit(root, ['commit', '--quiet', '-m', 'test fixture']);
}

async function waitForHandshake(
  path: string,
  child: Deno.ChildProcess,
): Promise<InterruptHandshake> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      return parseInterruptHandshake(await Deno.readTextFile(path));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) {
        child.kill('SIGKILL');
        await child.status;
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  child.kill('SIGKILL');
  await child.status;
  throw new Error(`Timed out waiting for interrupt handshake at ${path}`);
}

function parseInterruptHandshake(source: string): InterruptHandshake {
  const value: unknown = JSON.parse(source);
  if (
    typeof value !== 'object' || value === null ||
    !('args' in value) || !Array.isArray(value.args) ||
    !value.args.every((arg) => typeof arg === 'string') ||
    !('cwd' in value) || typeof value.cwd !== 'string' ||
    !('serviceManifest' in value) || typeof value.serviceManifest !== 'string'
  ) {
    throw new Error('Interrupt helper wrote an invalid handshake.');
  }
  return {
    args: value.args,
    cwd: value.cwd,
    serviceManifest: value.serviceManifest,
  };
}

function expectedPublishArgs(mode: 'publish' | 'preflight'): readonly string[] {
  return mode === 'publish' ? ['publish', '--allow-dirty'] : [
    'publish',
    '--allow-dirty',
    '--no-provenance',
    '--token',
    'jsr-preflight-no-upload-invalid-token',
  ];
}

function isPathInside(parent: string, candidate: string): boolean {
  return candidate === parent || candidate.startsWith(`${parent}/`);
}

async function removeFixtureWorktree(root: string, worktree: string): Promise<void> {
  await runGit(root, ['worktree', 'remove', '--force', worktree]);
  await runGit(root, ['worktree', 'prune']);
}

async function gitOutput(root: string, args: readonly string[]): Promise<string> {
  const result = await new Deno.Command('git', {
    args: ['-C', root, ...args],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!result.success) {
    throw new Error(new TextDecoder().decode(result.stderr));
  }
  return new TextDecoder().decode(result.stdout);
}

async function runGit(root: string, args: readonly string[]): Promise<void> {
  await gitOutput(root, args);
}
