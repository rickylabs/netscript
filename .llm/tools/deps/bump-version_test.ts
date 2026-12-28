import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';

async function run(command: string, args: string[], cwd: string) {
  const output = await new Deno.Command(command, {
    args,
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    code: output.code,
    stdout: new TextDecoder().decode(output.stdout),
    stderr: new TextDecoder().decode(output.stderr),
  };
}

Deno.test('bump-version wrapper preserves native dry-run output', async () => {
  const temp = await Deno.makeTempDir({ prefix: 'netscript-bump-version-' });
  try {
    await Deno.writeTextFile(`${temp}/deno.json`, '{"version":"1.2.3","publish":false}\n');
    const native = await run('deno', ['bump-version', 'patch', '--dry-run'], temp);
    const wrapped = await run(
      'deno',
      [
        'run',
        '--allow-read',
        '--allow-run',
        '--allow-env',
        `${Deno.cwd()}/.llm/tools/deps/bump-version.ts`,
        '--cwd',
        temp,
        '--json',
        'patch',
        '--dry-run',
      ],
      Deno.cwd(),
    );
    const result = JSON.parse(wrapped.stdout) as {
      exitCode: number;
      stdout: string;
      stderr: string;
    };
    assertEquals(wrapped.code, native.code);
    assertEquals(result.exitCode, native.code);
    assertEquals(result.stdout, native.stdout);
    assertEquals(result.stderr, native.stderr);
    assertStringIncludes(result.stdout, '1.2.3 -> 1.2.4');
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});

Deno.test('bump-version wrapper coordinates an exact version with zero residue', async () => {
  const temp = await Deno.makeTempDir({ prefix: 'netscript-bump-version-exact-' });
  try {
    await Deno.mkdir(`${temp}/packages/example`, { recursive: true });
    await Deno.writeTextFile(
      `${temp}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: ['packages/*'], publish: false }, null, 2) +
        '\n',
    );
    await Deno.writeTextFile(
      `${temp}/packages/example/deno.json`,
      JSON.stringify({ name: '@netscript/example', version: '1.2.3' }, null, 2) + '\n',
    );
    await Deno.writeTextFile(
      `${temp}/deno.lock`,
      JSON.stringify(
        {
          workspace: {
            members: { 'packages/example': { dependencies: ['jsr:@netscript/example@1.2.3'] } },
          },
        },
        null,
        2,
      ) + '\n',
    );
    await Deno.writeTextFile(
      `${temp}/packages/example/deno.lock`,
      JSON.stringify(
        {
          workspace: {
            members: { '.': { dependencies: ['jsr:@netscript/example@1.2.3'] } },
          },
        },
        null,
        2,
      ) + '\n',
    );
    await run('git', ['init'], temp);
    await run('git', ['add', 'deno.lock', 'packages/example/deno.lock'], temp);
    const wrapped = await run(
      'deno',
      [
        'run',
        '--allow-read',
        '--allow-write',
        '--allow-run',
        '--allow-env',
        `${Deno.cwd()}/.llm/tools/deps/bump-version.ts`,
        '--cwd',
        temp,
        '--json',
        '1.3.0',
      ],
      Deno.cwd(),
    );
    const result = JSON.parse(wrapped.stdout) as { ok: boolean; files: string[] };
    assertEquals(wrapped.code, 0);
    assertEquals(result.ok, true);
    assertEquals(result.files.length, 4);
    for (
      const path of [
        `${temp}/deno.json`,
        `${temp}/packages/example/deno.json`,
        `${temp}/deno.lock`,
        `${temp}/packages/example/deno.lock`,
      ]
    ) {
      assertStringIncludes(await Deno.readTextFile(path), '1.3.0');
      assertEquals((await Deno.readTextFile(path)).includes('1.2.3'), false);
    }
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});

Deno.test('coordinated bump discovers and rewrites only the two tracked dogfood version surfaces', async () => {
  const temp = await Deno.makeTempDir({ prefix: 'netscript-dogfood-version-bump-' });
  try {
    await Deno.mkdir(`${temp}/packages/example`, { recursive: true });
    await Deno.mkdir(`${temp}/.agents/generated/consumer-skills/.llm/tools`, { recursive: true });
    await Deno.writeTextFile(
      `${temp}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: ['packages/*'], publish: false }) + '\n',
    );
    await Deno.writeTextFile(
      `${temp}/packages/example/deno.json`,
      JSON.stringify({ name: '@netscript/example', version: '1.2.3' }) + '\n',
    );
    const generatedFiles = [
      '.agents/generated/consumer-skills/.llm/tools/release.json',
      '.agents/generated/consumer-skills/.mcp.json',
    ];
    for (const relativePath of generatedFiles) {
      await Deno.writeTextFile(
        `${temp}/${relativePath}`,
        JSON.stringify({ cli: 'jsr:@netscript/cli@1.2.3' }) + '\n',
      );
    }
    const unrelated = '.agents/generated/consumer-skills/unrelated.json';
    await Deno.writeTextFile(
      `${temp}/${unrelated}`,
      JSON.stringify({ cli: 'jsr:@netscript/cli@1.2.3' }) + '\n',
    );
    assertEquals((await run('git', ['init'], temp)).code, 0);
    assertEquals((await run('git', ['add', ...generatedFiles, unrelated], temp)).code, 0);

    const {
      coordinateVersionBump,
      discoverVersionFiles,
      GENERATED_CONSUMER_VERSION_FILES,
    } = await import('./bump-version.ts');
    assertEquals(GENERATED_CONSUMER_VERSION_FILES, generatedFiles);
    const discovered = await discoverVersionFiles(temp);
    for (const relativePath of generatedFiles) {
      assertEquals(discovered.includes(`${temp}/${relativePath}`), true);
    }
    assertEquals(discovered.includes(`${temp}/${unrelated}`), false);

    const bump = await coordinateVersionBump(temp, '1.3.0');
    for (const relativePath of generatedFiles) {
      assertEquals(bump.files.includes(`${temp}/${relativePath}`), true);
      assertStringIncludes(await Deno.readTextFile(`${temp}/${relativePath}`), '@1.3.0');
    }
    assertStringIncludes(await Deno.readTextFile(`${temp}/${unrelated}`), '@1.2.3');
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});

for (
  const [name, newVersion] of [
    ['stable', '1.3.0'],
    ['canary', '1.2.3-canary.1'],
  ] as const
) {
  Deno.test(`coordinated ${name} bump preserves third-party versions`, async () => {
    const temp = await Deno.makeTempDir({ prefix: `netscript-${name}-identity-bump-` });
    try {
      await Deno.mkdir(`${temp}/packages/example`, { recursive: true });
      await Deno.writeTextFile(
        `${temp}/deno.json`,
        JSON.stringify(
          {
            version: '1.2.3',
            workspace: ['packages/*'],
            imports: {
              stream: 'npm:stream@1.2.3',
              streamRange: 'npm:stream@^1.2.3',
            },
            publish: false,
          },
          null,
          2,
        ) + '\n',
      );
      await Deno.writeTextFile(
        `${temp}/packages/example/deno.json`,
        JSON.stringify(
          {
            name: '@netscript/example',
            version: '1.2.3',
            imports: {
              desktop: 'jsr:@netscript/sdk@1.2.3/desktop',
              ranged: 'jsr:@netscript/example@^1.2.3',
              npmMirror: 'npm:@netscript/example@1.2.3',
            },
          },
          null,
          2,
        ) + '\n',
      );
      await Deno.writeTextFile(
        `${temp}/packages/example/scaffold.plugin.json`,
        JSON.stringify(
          {
            version: '1.2.3',
            dependencies: {
              '@netscript/plugin': '1.2.3',
              '@netscript/sdk': '>=1.2.3',
            },
          },
          null,
          2,
        ) + '\n',
      );
      await Deno.writeTextFile(
        `${temp}/deno.lock`,
        JSON.stringify(
          {
            version: '5',
            specifiers: { 'npm:stream@1.2.3': '1.2.3' },
            npm: { 'stream@1.2.3': { integrity: 'sha512-genuine-third-party-pin' } },
            workspace: {
              members: {
                'packages/example': {
                  dependencies: ['jsr:@netscript/example@1.2.3'],
                },
              },
            },
          },
          null,
          2,
        ) + '\n',
      );
      assertEquals((await run('git', ['init'], temp)).code, 0);
      assertEquals((await run('git', ['add', 'deno.lock'], temp)).code, 0);

      const { coordinateVersionBump, findVersionResidue } = await import('./bump-version.ts');
      await coordinateVersionBump(temp, newVersion, name);

      const rootManifest = await Deno.readTextFile(`${temp}/deno.json`);
      const memberManifest = await Deno.readTextFile(`${temp}/packages/example/deno.json`);
      const scaffold = await Deno.readTextFile(
        `${temp}/packages/example/scaffold.plugin.json`,
      );
      const lock = await Deno.readTextFile(`${temp}/deno.lock`);

      assertStringIncludes(rootManifest, `"version": "${newVersion}"`);
      assertStringIncludes(rootManifest, `"stream": "npm:stream@1.2.3"`);
      assertStringIncludes(rootManifest, `"streamRange": "npm:stream@^1.2.3"`);
      assertStringIncludes(memberManifest, `"version": "${newVersion}"`);
      assertStringIncludes(memberManifest, `jsr:@netscript/sdk@${newVersion}/desktop`);
      assertStringIncludes(memberManifest, `jsr:@netscript/example@^${newVersion}`);
      assertStringIncludes(memberManifest, `npm:@netscript/example@${newVersion}`);
      assertStringIncludes(scaffold, `"version": "${newVersion}"`);
      assertStringIncludes(scaffold, `"@netscript/plugin": "${newVersion}"`);
      assertStringIncludes(scaffold, `"@netscript/sdk": ">=${newVersion}"`);
      assertStringIncludes(lock, `"npm:stream@1.2.3": "1.2.3"`);
      assertStringIncludes(lock, `"stream@1.2.3"`);
      assertStringIncludes(lock, `jsr:@netscript/example@${newVersion}`);
      assertEquals(await findVersionResidue(temp, '1.2.3'), []);
    } finally {
      await Deno.remove(temp, { recursive: true });
    }
  });
}

Deno.test('discoverVersionFiles includes tracked locks and excludes untracked adjacent locks', async () => {
  const { discoverVersionFiles } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-tracked-lock-discovery-' });
  try {
    await Deno.mkdir(`${root}/packages/tracked`, { recursive: true });
    await Deno.mkdir(`${root}/packages/untracked`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: ['packages/*'] }),
    );
    for (const member of ['tracked', 'untracked']) {
      await Deno.writeTextFile(
        `${root}/packages/${member}/deno.json`,
        JSON.stringify({ name: `@netscript/${member}`, version: '1.2.3' }),
      );
      await Deno.writeTextFile(`${root}/packages/${member}/deno.lock`, '{"version":"4"}\n');
    }
    await Deno.writeTextFile(`${root}/deno.lock`, '{"version":"4"}\n');
    assertEquals((await run('git', ['init'], root)).code, 0);
    assertEquals(
      (await run('git', ['add', 'deno.lock', 'packages/tracked/deno.lock'], root)).code,
      0,
    );

    const files = await discoverVersionFiles(root);
    assertEquals(files.includes(`${root}/deno.lock`), true);
    assertEquals(files.includes(`${root}/packages/tracked/deno.lock`), true);
    assertEquals(files.includes(`${root}/packages/untracked/deno.lock`), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('discoverVersionFiles falls back to existing locks outside a Git worktree', async () => {
  const { discoverVersionFiles } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-non-git-lock-discovery-' });
  try {
    await Deno.mkdir(`${root}/packages/example`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: ['packages/*'] }),
    );
    await Deno.writeTextFile(
      `${root}/packages/example/deno.json`,
      JSON.stringify({ name: '@netscript/example', version: '1.2.3' }),
    );
    await Deno.writeTextFile(`${root}/deno.lock`, '{"version":"4"}\n');
    await Deno.writeTextFile(`${root}/packages/example/deno.lock`, '{"version":"4"}\n');
    await Deno.mkdir(`${root}/resources/examples/mobile`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/resources/examples/mobile/deno.lock`,
      '{"version":"4"}\n',
    );

    const files = await discoverVersionFiles(root);
    assertEquals(files.includes(`${root}/deno.lock`), true);
    assertEquals(files.includes(`${root}/packages/example/deno.lock`), true);
    assertEquals(files.includes(`${root}/resources/examples/mobile/deno.lock`), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('findVersionResidue reports a prior release retained in a nested member lock', async () => {
  const { findVersionResidue } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-nested-lock-residue-' });
  try {
    await Deno.mkdir(`${root}/packages/example`, { recursive: true });
    await Deno.writeTextFile(`${root}/deno.json`, '{"version":"0.0.2"}\n');
    await Deno.writeTextFile(
      `${root}/packages/example/deno.lock`,
      '{"workspace":{"dependencies":["jsr:@netscript/sdk@0.0.1-beta.12"]}}\n',
    );
    assertEquals(await findVersionResidue(root, '0.0.1-beta.12'), [
      `${root}/packages/example/deno.lock`,
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('findVersionResidue ignores a same-core canary and reports an exact stable residue', async () => {
  const { findVersionResidue } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-same-core-canary-residue-' });
  try {
    await Deno.writeTextFile(`${root}/deno.json`, '{"version":"0.0.2-canary.1"}\n');
    await Deno.writeTextFile(
      `${root}/deno.lock`,
      '{"specifier":"jsr:@netscript/sdk@0.0.2-canary.1"}\n',
    );
    assertEquals(await findVersionResidue(root, '0.0.2'), []);

    await Deno.writeTextFile(`${root}/stale.json`, '{"specifier":"jsr:@netscript/sdk@^0.0.2"}\n');
    assertEquals(await findVersionResidue(root, '0.0.2'), [`${root}/stale.json`]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('findVersionResidue excludes captured public-surface baseline snapshots', async () => {
  const { findVersionResidue } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-residue-' });
  try {
    // A live manifest correctly bumped to the new version → not residue.
    await Deno.writeTextFile(`${root}/deno.json`, JSON.stringify({ version: '0.0.1-beta.9' }));
    // A captured surface snapshot legitimately embedding the previous version →
    // must NOT be flagged as residue (it is the baseline the next release diffs
    // against, not a live version manifest).
    await Deno.mkdir(`${root}/.llm/tools/release/baselines`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/.llm/tools/release/baselines/public-surfaces.json`,
      JSON.stringify({ rootVersion: '0.0.1-beta.8', packages: {} }),
    );
    const residue = await findVersionResidue(root, '0.0.1-beta.8');
    assertEquals(residue, []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('findVersionResidue excludes test fixtures that pin prior published releases', async () => {
  const { findVersionResidue } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-fixture-residue-' });
  try {
    await Deno.mkdir(`${root}/packages/cli/src/agent/init/fixtures`, { recursive: true });
    await Deno.mkdir(`${root}/packages/fresh/tests/type-fixtures`, { recursive: true });
    await Deno.writeTextFile(`${root}/deno.json`, '{"version":"0.0.5"}\n');
    await Deno.writeTextFile(
      `${root}/packages/cli/src/agent/init/fixtures/prior-release.mcp.json`,
      '{"specifier":"jsr:@netscript/cli@0.0.4"}\n',
    );
    await Deno.writeTextFile(
      `${root}/packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`,
      '{"imports":{"@netscript/fresh":"jsr:@netscript/fresh@0.0.4"}}\n',
    );
    assertEquals(await findVersionResidue(root, '0.0.4'), []);

    // The same pin OUTSIDE a fixtures directory is still residue.
    await Deno.writeTextFile(`${root}/stale.json`, '{"specifier":"jsr:@netscript/cli@0.0.4"}\n');
    assertEquals(await findVersionResidue(root, '0.0.4'), [`${root}/stale.json`]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('findVersionResidue reports stale generated TypeScript and retains deliberate exclusions', async () => {
  const { findVersionResidue } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-generated-residue-' });
  try {
    await Deno.mkdir(`${root}/packages/example/src`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/packages/example/src/assets.generated.ts`,
      "export const pin = 'jsr:@netscript/sdk@0.0.4';\n",
    );
    for (const excluded of ['.llm/tmp', '.llm/runs/run', '.data', '.llm/tools/release/baselines']) {
      await Deno.mkdir(`${root}/${excluded}`, { recursive: true });
      await Deno.writeTextFile(
        `${root}/${excluded}/stale.generated.ts`,
        "export const pin = 'jsr:@netscript/sdk@0.0.4';\n",
      );
    }
    assertEquals(await findVersionResidue(root, '0.0.4'), [
      `${root}/packages/example/src/assets.generated.ts`,
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

for (const mode of ['stable', 'canary'] as const) {
  Deno.test(`coordinated ${mode} bump keeps nested tracked reference locks coherent`, async () => {
    const { coordinateVersionBump, discoverVersionFiles, findVersionResidue } = await import(
      './bump-version.ts'
    );
    const root = await Deno.makeTempDir({ prefix: 'ns-reference-lock-bump-' });
    const nestedLock = `${root}/resources/examples/mobile/deno.lock`;
    const ignoredLock = `${root}/.llm/runs/capture/deno.lock`;
    const untrackedLock = `${root}/resources/examples/local/deno.lock`;
    const newVersion = mode === 'stable' ? '1.3.0' : '1.3.0-canary.1';
    const lock = JSON.stringify(
      {
        version: '5',
        specifiers: {
          'npm:react@1.2.3': '1.2.3',
        },
        workspace: {
          dependencies: ['npm:react@1.2.3', 'jsr:@netscript/sdk@1.2.3'],
          members: {
            'jsr:@netscript/sdk@1.2.3': {
              dependencies: ['jsr:@netscript/config@1.2.3'],
            },
          },
        },
      },
      null,
      2,
    );
    try {
      await Deno.writeTextFile(
        `${root}/deno.json`,
        JSON.stringify({ version: '1.2.3', workspace: [] }),
      );
      for (const path of [nestedLock, ignoredLock, untrackedLock]) {
        await Deno.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
        await Deno.writeTextFile(path, lock);
      }
      assertEquals((await run('git', ['init'], root)).code, 0);
      assertEquals(
        (await run('git', ['add', 'resources/examples/mobile/deno.lock', '.llm/runs'], root)).code,
        0,
      );

      const files = await discoverVersionFiles(root);
      assertEquals(files.includes(nestedLock), true);
      assertEquals(files.includes(ignoredLock), false);
      assertEquals(files.includes(untrackedLock), false);
      assertEquals(
        await findVersionResidue(root, '1.2.3'),
        [`${root}/deno.json`, untrackedLock, nestedLock].sort(),
      );

      const result = await coordinateVersionBump(root, newVersion, mode);
      assertEquals(result.files.includes(nestedLock), true);
      const bumped = JSON.parse(await Deno.readTextFile(nestedLock));
      assertEquals(bumped.version, '5');
      assertEquals(bumped.workspace.members[`jsr:@netscript/sdk@${newVersion}`].dependencies, [
        `jsr:@netscript/config@${newVersion}`,
      ]);
      assertEquals(bumped.specifiers['npm:react@1.2.3'], '1.2.3');
      assertEquals(bumped.workspace.dependencies, [
        'npm:react@1.2.3',
        `jsr:@netscript/sdk@${newVersion}`,
      ]);
      assertEquals(await Deno.readTextFile(ignoredLock), lock);
      assertEquals(await Deno.readTextFile(untrackedLock), lock);
      // Local stale locks remain visible to residue detection; discovery must not stage them.
      assertEquals(await findVersionResidue(root, '1.2.3'), [untrackedLock]);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  });
}

Deno.test('coordinated bump includes maintained fixture locks but preserves historical fixtures', async () => {
  const { coordinateVersionBump, discoverVersionFiles, findVersionResidue } = await import(
    './bump-version.ts'
  );
  const root = await Deno.makeTempDir({ prefix: 'ns-maintained-fixture-bump-' });
  const maintained = 'packages/cli/e2e/fixtures/desktop-native/deno.lock';
  const historical = 'packages/cli/e2e/fixtures/prior-release/deno.lock';
  const untracked = 'packages/cli/e2e/fixtures/local/deno.lock';
  const lock =
    '{"version":"5","workspace":{"dependencies":["jsr:@netscript/sdk@1.2.3","npm:react@1.2.3"]}}\n';
  try {
    await Deno.writeTextFile(
      `${root}/deno.json`,
      '{"version":"1.2.3","workspace":[]}\n',
    );
    for (const path of [maintained, historical, untracked]) {
      await Deno.mkdir(`${root}/${path.slice(0, path.lastIndexOf('/'))}`, { recursive: true });
      await Deno.writeTextFile(`${root}/${path}`, lock);
    }
    assertEquals((await run('git', ['init'], root)).code, 0);
    assertEquals((await run('git', ['add', maintained, historical], root)).code, 0);
    const discovered = await discoverVersionFiles(root);
    assertEquals(discovered.includes(`${root}/${maintained}`), true);
    assertEquals(discovered.includes(`${root}/${historical}`), false);
    assertEquals(discovered.includes(`${root}/${untracked}`), false);
    assertEquals(await findVersionResidue(root, '1.2.3'), [
      `${root}/deno.json`,
      `${root}/${maintained}`,
    ]);
    await coordinateVersionBump(root, '1.3.0');
    assertEquals(
      await Deno.readTextFile(`${root}/${maintained}`),
      lock.replace('jsr:@netscript/sdk@1.2.3', 'jsr:@netscript/sdk@1.3.0'),
    );
    assertEquals(await Deno.readTextFile(`${root}/${historical}`), lock);
    assertEquals(await Deno.readTextFile(`${root}/${untracked}`), lock);
    assertEquals(await findVersionResidue(root, '1.2.3'), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('release keeps measured PG18 versions and still checks adjacent files', async () => {
  const { coordinateVersionBump, findVersionResidue } = await import('./bump-version.ts');
  const root = await Deno.makeTempDir({ prefix: 'ns-measured-versions-' });
  try {
    const folder = `${root}/docs/presentation/data`;
    await Deno.mkdir(folder, { recursive: true });
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: [] }),
    );
    const measured = JSON.stringify({
      cells: [{ version: '1.2.3', name: '@netscript/service@1.2.3' }],
    });
    const snapshot = `${folder}/pg18.json`;
    await Deno.writeTextFile(snapshot, measured);
    const nextSnapshot = `${root}/docs/content/_data/pg18.json`;
    await Deno.mkdir(`${root}/docs/content/_data`, { recursive: true });
    await Deno.writeTextFile(nextSnapshot, measured);
    const live = `${folder}/deno.json`;
    await Deno.writeTextFile(live, JSON.stringify({ version: '1.2.3' }));
    await coordinateVersionBump(root, '1.2.4-canary.1', 'canary');
    assertEquals(await Deno.readTextFile(snapshot), measured);
    assertEquals(await Deno.readTextFile(nextSnapshot), measured);
    assertEquals(await findVersionResidue(root, '1.2.3'), [live]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('discoverVersionFiles and findVersionResidue scope exclusions relative to root even under .llm/tmp', async () => {
  const { coordinateVersionBump, discoverVersionFiles, findVersionResidue } = await import(
    './bump-version.ts'
  );
  const outer = await Deno.makeTempDir({ prefix: 'ns-rehearsal-parent-' });
  const root = `${outer}/.llm/tmp/rehearsal/repo`;
  const memberLock = `${root}/packages/fresh-ui/deno.lock`;
  const innerExcludedLock = `${root}/.llm/tmp/scratch/deno.lock`;
  const staleLiveJson = `${root}/stale.json`;
  const lock = '{"version":"5","workspace":{"dependencies":["jsr:@netscript/sdk@1.2.3"]}}\n';
  try {
    await Deno.mkdir(`${root}/packages/fresh-ui`, { recursive: true });
    await Deno.mkdir(`${root}/.llm/tmp/scratch`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: ['packages/*'] }) + '\n',
    );
    await Deno.writeTextFile(
      `${root}/packages/fresh-ui/deno.json`,
      JSON.stringify({ name: '@netscript/fresh-ui', version: '1.2.3' }) + '\n',
    );
    await Deno.writeTextFile(`${root}/deno.lock`, lock);
    await Deno.writeTextFile(memberLock, lock);
    await Deno.writeTextFile(innerExcludedLock, lock);
    await Deno.writeTextFile(staleLiveJson, '{"specifier":"jsr:@netscript/sdk@1.2.3"}\n');

    // Non-git fallback under a `.llm/tmp` parent path must still discover member lock and exclude inner `.llm/tmp`.
    const nonGitFiles = await discoverVersionFiles(root);
    assertEquals(nonGitFiles.includes(memberLock), true);
    assertEquals(nonGitFiles.includes(innerExcludedLock), false);

    // Git-tracked discovery under a `.llm/tmp` parent path must also discover member lock and exclude inner `.llm/tmp`.
    assertEquals((await run('git', ['init'], root)).code, 0);
    assertEquals(
      (await run('git', [
        'add',
        'deno.lock',
        'packages/fresh-ui/deno.lock',
        '.llm/tmp/scratch/deno.lock',
      ], root))
        .code,
      0,
    );
    const gitFiles = await discoverVersionFiles(root);
    assertEquals(gitFiles.includes(memberLock), true);
    assertEquals(gitFiles.includes(innerExcludedLock), false);

    await coordinateVersionBump(root, '1.3.0-alpha.1', 'preview');
    assertStringIncludes(await Deno.readTextFile(memberLock), 'jsr:@netscript/sdk@1.3.0-alpha.1');
    assertEquals(await Deno.readTextFile(innerExcludedLock), lock);
    // Residue scan under a `.llm/tmp` parent must still flag live repo residue while ignoring inner `.llm/tmp`.
    assertEquals(await findVersionResidue(root, '1.2.3'), [staleLiveJson]);

    // Member scaffold.plugin.json walk must also scope node_modules/.generated relative to memberDir.
    const nodeModulesCheckout = `${outer}/node_modules/rehearsal-repo`;
    const scaffoldManifest = `${nodeModulesCheckout}/plugins/demo/scaffold.plugin.json`;
    const ignoredNestedScaffold =
      `${nodeModulesCheckout}/plugins/demo/.generated/scaffold.plugin.json`;
    await Deno.mkdir(`${nodeModulesCheckout}/plugins/demo/.generated`, { recursive: true });
    await Deno.writeTextFile(
      `${nodeModulesCheckout}/deno.json`,
      JSON.stringify({ version: '1.2.3', workspace: ['plugins/*'] }) + '\n',
    );
    await Deno.writeTextFile(
      `${nodeModulesCheckout}/plugins/demo/deno.json`,
      JSON.stringify({ name: '@netscript/plugin-demo', version: '1.2.3' }) + '\n',
    );
    await Deno.writeTextFile(scaffoldManifest, '{"version":"1.2.3"}\n');
    await Deno.writeTextFile(ignoredNestedScaffold, '{"version":"1.2.3"}\n');
    const scaffoldFiles = await discoverVersionFiles(nodeModulesCheckout);
    assertEquals(scaffoldFiles.includes(scaffoldManifest), true);
    assertEquals(scaffoldFiles.includes(ignoredNestedScaffold), false);
  } finally {
    await Deno.remove(outer, { recursive: true });
  }
});
