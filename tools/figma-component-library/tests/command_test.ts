import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@^1';
import { formatCommandError, runLibraryCommand } from '../cli.ts';
import {
  PUBLICATION_STAGING_PREFIX,
  PublicationCleanupError,
  writePublication,
} from '../src/publication.ts';
import { fixtureCollections, fixtureInput } from './fixture.ts';
import { generateLibrary } from '../src/generate.ts';
import { importLibrary } from '../src/native/import-library.ts';
import { MockFigma } from './mock-figma.ts';

Deno.test('generation, verification and rejected controls use the public command without partial output', async () => {
  const root = await Deno.makeTempDir();
  try {
    const source = fixtureInput();
    const output = `${root}/valid`;
    assertEquals((await runLibraryCommand(['generate', '--output', output], source)).ok, true);
    assertEquals(
      (await runLibraryCommand(['verify', '--library', `${output}/library.json`], source)).ok,
      true,
    );
    const invalid = `${root}/invalid`;
    await assertRejects(
      () =>
        runLibraryCommand(['generate', '--output', invalid], {
          ...source,
          collections: fixtureCollections().slice(0, 1),
        }),
      Error,
      'Missing token binding',
    );
    await assertRejects(() => Deno.stat(invalid), Deno.errors.NotFound);
    await assertRejects(
      () => runLibraryCommand(['generate', '--dry-run', '--output', invalid], source),
      Error,
      'does not accept --dry-run',
    );
    await assertRejects(
      () => runLibraryCommand(['generate', '--unknown', '--output', invalid], source),
      Error,
      'Unknown option',
    );
    await assertRejects(
      () => runLibraryCommand(['generate', '--output', output], source),
      Deno.errors.AlreadyExists,
    );
    assertEquals(
      (await runLibraryCommand(['verify', '--library', `${output}/library.json`], source)).ok,
      true,
    );
    const inventory = await runLibraryCommand(['inventory'], source);
    assertEquals(inventory.ok, true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('the executable generates and verifies both selected and full registry inventories', async () => {
  const root = await Deno.makeTempDir();
  try {
    const cli = new URL('../cli.ts', import.meta.url);
    const run = (args: string[]): Promise<Deno.CommandOutput> =>
      new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--frozen',
          '--allow-read',
          '--allow-write',
          '--allow-sys=uid',
          cli.href,
          ...args,
        ],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
    const selected = await run(['generate', '--items', 'button', '--output', `${root}/selected`]);
    assertEquals(selected.code, 0, new TextDecoder().decode(selected.stderr));
    const summary = JSON.parse(new TextDecoder().decode(selected.stdout));
    assertEquals(summary.coverage.complete, false);
    assertEquals(summary.coverage.selected, ['button']);
    assertEquals((await run(['verify', '--library', `${root}/selected/library.json`])).code, 0);
    const full = await run(['generate', '--output', `${root}/full`]);
    assertEquals(full.code, 0, new TextDecoder().decode(full.stderr));
    const result = JSON.parse(new TextDecoder().decode(full.stdout));
    assertEquals(result.coverage.complete, true);
    assertEquals(result.coverage.omitted, []);
    assertEquals((await run(['verify', '--library', `${root}/full/library.json`])).code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

const stagingLeftovers = (dir: string): string[] =>
  Array.from(Deno.readDirSync(dir), (entry) => entry.name).filter((name) =>
    name.startsWith(PUBLICATION_STAGING_PREFIX)
  );

Deno.test('publication rejects unsafe names before any effect and publishes atomically from a staging directory', async () => {
  const root = await Deno.makeTempDir();
  try {
    const output = `${root}/output`;
    const signal = new AbortController().signal;
    await assertRejects(
      () => writePublication(output, { '../escape.json': '{}' }, signal),
      Error,
      'Invalid publication filenames',
    );
    await assertRejects(() => Deno.lstat(output), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(root), []);
    let observedStaging: string[] = [];
    const observed = {
      'a.json': 'first',
      get 'b.json'(): string {
        // While files are being written the live target must not exist yet.
        observedStaging = stagingLeftovers(root);
        try {
          Deno.lstatSync(output);
          throw new Error('live target existed before atomic publish');
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
        }
        return 'second';
      },
    };
    await writePublication(output, observed, signal);
    assertEquals(observedStaging.length, 1);
    assertEquals(await Deno.readTextFile(`${output}/a.json`), 'first');
    assertEquals(await Deno.readTextFile(`${output}/b.json`), 'second');
    assertEquals(stagingLeftovers(root), []);
    assertEquals(Array.from(Deno.readDirSync(output), (entry) => entry.name).sort(), [
      'a.json',
      'b.json',
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('publication failure mid-write leaves no target directory and removes the staging directory', async () => {
  const root = await Deno.makeTempDir();
  try {
    const output = `${root}/output`;
    const signal = new AbortController().signal;
    const failure = {
      'a.json': '{}',
      get 'b.json'(): string {
        throw new Error('Injected output failure');
      },
      'c.json': '{}',
    };
    await assertRejects(
      () => writePublication(output, failure, signal),
      Error,
      'Injected output failure',
    );
    await assertRejects(() => Deno.lstat(output), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(root), []);
    assertEquals(Array.from(Deno.readDirSync(root)), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('publication rejects an existing target or symlinked ancestor without touching it or leaving staging', async () => {
  const root = await Deno.makeTempDir();
  try {
    const signal = new AbortController().signal;
    const output = `${root}/output`;
    await writePublication(output, { 'a.json': 'original' }, signal);
    await assertRejects(
      () => writePublication(output, { 'a.json': 'replacement' }, signal),
      Deno.errors.AlreadyExists,
    );
    assertEquals(await Deno.readTextFile(`${output}/a.json`), 'original');
    const emptyTarget = `${root}/empty-target`;
    await Deno.mkdir(emptyTarget);
    await assertRejects(
      () => writePublication(emptyTarget, { 'a.json': '{}' }, signal),
      Deno.errors.AlreadyExists,
    );
    assertEquals(Array.from(Deno.readDirSync(emptyTarget)), []);
    const fileTarget = `${root}/file-target`;
    await Deno.writeTextFile(fileTarget, 'keep');
    await assertRejects(
      () => writePublication(fileTarget, { 'a.json': '{}' }, signal),
      Deno.errors.AlreadyExists,
    );
    assertEquals(await Deno.readTextFile(fileTarget), 'keep');
    const danglingLink = `${root}/dangling-link`;
    await Deno.symlink(`${root}/nowhere`, danglingLink);
    await assertRejects(
      () => writePublication(danglingLink, { 'a.json': '{}' }, signal),
      Deno.errors.AlreadyExists,
    );
    await assertRejects(() => Deno.lstat(`${root}/nowhere`), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(root), []);
    const symTarget = `${root}/sym-target`;
    await Deno.mkdir(`${symTarget}/sub`, { recursive: true });
    await Deno.symlink(symTarget, `${root}/sym-link`);
    await assertRejects(
      () => writePublication(`${root}/sym-link/out`, { 'a.json': '{}' }, signal),
      Error,
      'symlinked publication ancestor',
    );
    await assertRejects(
      () => writePublication(`${root}/sym-link/sub/out`, { 'a.json': '{}' }, signal),
      Error,
      'symlinked publication ancestor',
    );
    await assertRejects(() => Deno.lstat(`${symTarget}/out`), Deno.errors.NotFound);
    await assertRejects(() => Deno.lstat(`${symTarget}/sub/out`), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(symTarget), []);
    assertEquals(stagingLeftovers(`${symTarget}/sub`), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('publication abort mid-write rolls back the staging directory without creating the target', async () => {
  const root = await Deno.makeTempDir();
  try {
    const output = `${root}/output`;
    const controller = new AbortController();
    const aborting = {
      'a.json': '{}',
      get 'b.json'(): string {
        controller.abort();
        return '{}';
      },
      'c.json': '{}',
    };
    const error = await assertRejects(() => writePublication(output, aborting, controller.signal));
    assert(error instanceof DOMException && error.name === 'AbortError', String(error));
    await assertRejects(() => Deno.lstat(output), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(root), []);
    const lastWrite = new AbortController();
    const abortOnLast = {
      'a.json': '{}',
      get 'z.json'(): string {
        lastWrite.abort();
        return '{}';
      },
    };
    const lastError = await assertRejects(() =>
      writePublication(output, abortOnLast, lastWrite.signal)
    );
    assert(lastError instanceof DOMException && lastError.name === 'AbortError');
    await assertRejects(() => Deno.lstat(output), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(root), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('publication refuses a target that appears or a parent that is swapped during staging', async () => {
  const root = await Deno.makeTempDir();
  try {
    const signal = new AbortController().signal;
    const raced = `${root}/raced`;
    const appears = {
      'a.json': 'ours',
      get 'b.json'(): string {
        Deno.mkdirSync(raced);
        Deno.writeTextFileSync(`${raced}/b.json`, 'foreign-content');
        return 'ours';
      },
    };
    await assertRejects(
      () => writePublication(raced, appears, signal),
      Deno.errors.AlreadyExists,
    );
    assertEquals(Array.from(Deno.readDirSync(raced), (entry) => entry.name), ['b.json']);
    assertEquals(await Deno.readTextFile(`${raced}/b.json`), 'foreign-content');
    assertEquals(stagingLeftovers(root), []);
    const victimDir = `${root}/victim-dir`;
    await Deno.mkdir(victimDir);
    await Deno.writeTextFile(`${victimDir}/a.json`, 'victim-data');
    const linked = `${root}/linked-dest`;
    const linkAppears = {
      'a.json': 'ours',
      get 'b.json'(): string {
        Deno.symlinkSync(victimDir, linked);
        return 'ours';
      },
    };
    await assertRejects(
      () => writePublication(linked, linkAppears, signal),
      Deno.errors.AlreadyExists,
    );
    assertEquals(Array.from(Deno.readDirSync(victimDir), (entry) => entry.name), ['a.json']);
    assertEquals(await Deno.readTextFile(`${victimDir}/a.json`), 'victim-data');
    assertEquals(stagingLeftovers(root), []);
    const victimParent = `${root}/victim-parent`;
    await Deno.mkdir(`${victimParent}/child`, { recursive: true });
    await Deno.writeTextFile(`${victimParent}/child/a.json`, 'victim-parent-data');
    const swappableParent = `${root}/swappable-parent`;
    await Deno.mkdir(swappableParent);
    const swapParent = {
      'a.json': 'ours',
      get 'b.json'(): string {
        Deno.renameSync(swappableParent, `${swappableParent}-moved`);
        Deno.symlinkSync(victimParent, swappableParent);
        return 'should-not-write';
      },
    };
    // A swapped parent makes staging cleanup unsafe, so nothing is removed through the new path.
    const swapped = await assertRejects(
      () => writePublication(`${swappableParent}/child`, swapParent, signal),
      AggregateError,
      'staging cleanup aborted',
    );
    assert(swapped instanceof PublicationCleanupError);
    const [left] = stagingLeftovers(`${swappableParent}-moved`);
    assertEquals(swapped.stagingDir, `${swappableParent}/${left}`);
    assert(swapped.message.includes(swapped.stagingDir));
    const cleanup = swapped.errors[1];
    assert(cleanup instanceof Error && cleanup.message.includes(swapped.stagingDir));
    assert(cleanup.message.includes('Refusing staging cleanup'));
    assertEquals(Array.from(Deno.readDirSync(victimParent), (entry) => entry.name), ['child']);
    assertEquals(Array.from(Deno.readDirSync(`${victimParent}/child`), (e) => e.name), ['a.json']);
    assertEquals(await Deno.readTextFile(`${victimParent}/child/a.json`), 'victim-parent-data');
    assertEquals(stagingLeftovers(`${swappableParent}-moved`).length, 1);
    // The staging directory left behind still holds exactly the file written before the swap.
    assertEquals(
      Array.from(Deno.readDirSync(`${swappableParent}-moved/${left}`), (entry) => entry.name),
      ['a.json'],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test({
  name: 'publication refuses an untrusted parent before staging and names it',
  ignore: Deno.build.os === 'windows',
  fn: async () => {
    const root = await Deno.makeTempDir();
    try {
      const signal = new AbortController().signal;
      const shared = `${root}/shared`;
      await Deno.mkdir(shared);
      for (const mode of [0o777, 0o770, 0o757]) {
        await Deno.chmod(shared, mode);
        const error = await assertRejects(
          () => writePublication(`${shared}/out`, { 'a.json': '{}' }, signal),
          Error,
          'Refusing untrusted publication parent',
        );
        assert(error.message.includes(shared), error.message);
        await assertRejects(() => Deno.lstat(`${shared}/out`), Deno.errors.NotFound);
        assertEquals(stagingLeftovers(shared), []);
      }
      // The sticky bit stops other accounts renaming or deleting our staging entries.
      await Deno.chmod(shared, 0o1777);
      await writePublication(`${shared}/out`, { 'a.json': 'sticky' }, signal);
      assertEquals(await Deno.readTextFile(`${shared}/out/a.json`), 'sticky');
      assertEquals(stagingLeftovers(shared), []);
    } finally {
      await Deno.chmod(`${root}/shared`, 0o700).catch(() => {});
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test('publication refuses cleanup when the staging directory itself is swapped and names the path', async () => {
  const root = await Deno.makeTempDir();
  try {
    const signal = new AbortController().signal;
    let impostor = '';
    const swapStaging = {
      'a.json': 'ours',
      get 'b.json'(): string {
        const [staging] = stagingLeftovers(root);
        impostor = `${root}/${staging}`;
        Deno.renameSync(impostor, `${root}/moved-staging`);
        Deno.mkdirSync(impostor);
        Deno.writeTextFileSync(`${impostor}/victim.json`, 'victim-data');
        return 'ours';
      },
    };
    const error = await assertRejects(
      () => writePublication(`${root}/output`, swapStaging, signal),
      PublicationCleanupError,
    );
    assert(error instanceof PublicationCleanupError);
    assertEquals(error.stagingDir, impostor);
    assert(String(error.errors[1]).includes(impostor));
    // Nothing inside the impostor directory or the moved original was removed.
    assertEquals(await Deno.readTextFile(`${impostor}/victim.json`), 'victim-data');
    assertEquals(Array.from(Deno.readDirSync(`${root}/moved-staging`), (e) => e.name), ['a.json']);
    await assertRejects(() => Deno.lstat(`${root}/output`), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('publication cleanup removes tracked files one by one and the staging directory without recursion', async () => {
  const root = await Deno.makeTempDir();
  const remove = Deno.remove;
  const calls: { path: string; recursive: boolean }[] = [];
  Deno.remove = (path: string | URL, options?: Deno.RemoveOptions): Promise<void> => {
    calls.push({ path: String(path), recursive: options?.recursive === true });
    return remove(path, options);
  };
  try {
    const signal = new AbortController().signal;
    let staging = '';
    const failure = {
      'a.json': 'first',
      'b.json': 'second',
      get 'c.json'(): string {
        staging = `${root}/${stagingLeftovers(root)[0]}`;
        throw new Error('Injected output failure');
      },
    };
    await assertRejects(
      () => writePublication(`${root}/output`, failure, signal),
      Error,
      'Injected output failure',
    );
    assertEquals(calls, [
      { path: `${staging}/a.json`, recursive: false },
      { path: `${staging}/b.json`, recursive: false },
      { path: staging, recursive: false },
    ]);
    assertEquals(Array.from(Deno.readDirSync(root)), []);
    calls.length = 0;
    // A foreign entry is never removed: the non-recursive final removal fails and names the path.
    const foreign = {
      'a.json': 'first',
      get 'b.json'(): string {
        staging = `${root}/${stagingLeftovers(root)[0]}`;
        Deno.writeTextFileSync(`${staging}/foreign.json`, 'foreign');
        throw new Error('Injected output failure');
      },
    };
    const leftBehind = await assertRejects(
      () => writePublication(`${root}/output`, foreign, signal),
      PublicationCleanupError,
    );
    assert(leftBehind instanceof PublicationCleanupError);
    assertEquals(leftBehind.stagingDir, staging);
    assertEquals(calls, [
      { path: `${staging}/a.json`, recursive: false },
      { path: staging, recursive: false },
    ]);
    assertEquals(Array.from(Deno.readDirSync(staging), (e) => e.name), ['foreign.json']);
    await Deno.remove(staging, { recursive: true });
    calls.length = 0;
    // A tracked name replaced by a different file is refused rather than removed.
    const replaced = {
      'a.json': 'first',
      get 'b.json'(): string {
        staging = `${root}/${stagingLeftovers(root)[0]}`;
        // Create the replacement before unlinking a.json so ext4 cannot reuse the freed inode.
        Deno.writeTextFileSync(`${root}/impostor.json`, 'impostor');
        Deno.renameSync(`${root}/impostor.json`, `${staging}/a.json`);
        throw new Error('Injected output failure');
      },
    };
    const refused = await assertRejects(
      () => writePublication(`${root}/output`, replaced, signal),
      PublicationCleanupError,
    );
    assert(refused instanceof PublicationCleanupError);
    assert(String(refused.errors[1]).includes('a.json is no longer the file this run created'));
    assertEquals(calls, []);
    assertEquals(await Deno.readTextFile(`${staging}/a.json`), 'impostor');
    await assertRejects(() => Deno.lstat(`${root}/output`), Deno.errors.NotFound);
  } finally {
    Deno.remove = remove;
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('publication honors an abort delivered at the final checkpoint before the rename', async () => {
  const root = await Deno.makeTempDir();
  try {
    const output = `${root}/output`;
    const controller = new AbortController();
    const signal = controller.signal;
    const check = signal.throwIfAborted.bind(signal);
    let completeCheckpoints = 0;
    // Abort at the second checkpoint that sees a complete staging directory: after the post-write
    // verification checkpoint passes, the only later one is immediately before the rename.
    signal.throwIfAborted = () => {
      const [staging] = stagingLeftovers(root);
      if (staging && Array.from(Deno.readDirSync(`${root}/${staging}`)).length === 2) {
        completeCheckpoints += 1;
        if (completeCheckpoints === 2) controller.abort();
      }
      check();
    };
    const error = await assertRejects(() =>
      writePublication(output, { 'a.json': '{}', 'b.json': '{}' }, signal)
    );
    assert(error instanceof DOMException && error.name === 'AbortError', String(error));
    assertEquals(completeCheckpoints, 2);
    await assertRejects(() => Deno.lstat(output), Deno.errors.NotFound);
    assertEquals(stagingLeftovers(root), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('command errors list the primary failure, every cleanup failure and the preserved staging path', () => {
  const primary = new Error('Injected output failure');
  const cleanup = new Error('Refusing staging cleanup (parent changed); left in place: /p/.s', {
    cause: new Error('Publication parent changed during publication'),
  });
  const formatted = formatCommandError(new PublicationCleanupError([primary, cleanup], '/p/.s'));
  assertEquals(formatted.split('\n'), [
    'Publication failed and staging cleanup aborted; staging directory left in place: /p/.s',
    '  primary: Injected output failure',
    '  cleanup: Refusing staging cleanup (parent changed); left in place: /p/.s; ' +
    'caused by: Publication parent changed during publication',
    '  staging directory left in place for manual review: /p/.s',
  ]);
  assertEquals(
    formatCommandError(new AggregateError([new Error('one'), 'two'], 'Several failures')),
    'Several failures\n  primary: one\n  cleanup: two',
  );
  assertEquals(formatCommandError(new Error('plain')), 'plain');
  assertEquals(formatCommandError('not an error'), 'Component-library command failed');
});

Deno.test('connect command rejects fixture, unverified fileKey and mismatched receipts before output, and previews cannot be published by its discovery glob', async () => {
  const root = await Deno.makeTempDir();
  try {
    const sources = fixtureInput();
    const bundle = generateLibrary(sources);
    const api = new MockFigma(sources.collections);
    assert(api.fileKey);
    const receipt = await importLibrary(api, bundle, sources, {
      provenance: 'fixture',
      fileKey: api.fileKey,
      signal: new AbortController().signal,
    });
    await runLibraryCommand(['generate', '--output', `${root}/library`], sources);
    await Deno.writeTextFile(`${root}/receipt.json`, JSON.stringify(receipt));
    const args = [
      'connect',
      '--library',
      `${root}/library/library.json`,
      '--receipt',
      `${root}/receipt.json`,
      '--output',
      `${root}/output`,
    ];
    await assertRejects(() => runLibraryCommand(args, sources), Error, 'Fixture receipt');
    await assertRejects(() => Deno.stat(`${root}/output`), Deno.errors.NotFound);
    const preview = await runLibraryCommand([...args, '--dry-run'], sources);
    assertEquals(preview.dryRun, true);
    const files = Array.from(Deno.readDirSync(`${root}/output`), (entry) => entry.name);
    assert(files.includes('example-button.figma.preview.ts'));
    assert(!files.some((name) => name.endsWith('.figma.ts')));
    await Deno.remove(`${root}/output`, { recursive: true });
    const withheldApi = new MockFigma(sources.collections, { fileKey: undefined });
    const unverifiedReceipt = await importLibrary(withheldApi, bundle, sources, {
      provenance: 'figma-editor',
      fileKey: 'OperatorEnteredFileKey1',
      signal: new AbortController().signal,
    });
    assertEquals(unverifiedReceipt.fileKeyProvenance, 'operator-entered');
    await Deno.writeTextFile(`${root}/receipt.json`, JSON.stringify(unverifiedReceipt));
    await assertRejects(() => runLibraryCommand(args, sources), Error, 'Unverified file key');
    await assertRejects(() => Deno.stat(`${root}/output`), Deno.errors.NotFound);
    const unverifiedPreview = await runLibraryCommand([...args, '--dry-run'], sources);
    assertEquals(unverifiedPreview.dryRun, true);
    const previewFiles = Array.from(Deno.readDirSync(`${root}/output`), (entry) => entry.name);
    assert(previewFiles.includes('example-button.figma.preview.ts'));
    assert(!previewFiles.some((name) => name.endsWith('.figma.ts')));
    await Deno.remove(`${root}/output`, { recursive: true });
    const bad = {
      ...receipt,
      provenance: 'figma-editor',
      components: [{ ...receipt.components[0], registryItem: 'unknown' }],
    };
    await Deno.writeTextFile(`${root}/receipt.json`, JSON.stringify(bad));
    await assertRejects(() => runLibraryCommand(args, sources), Error, 'mismatched receipt item');
    await assertRejects(() => Deno.stat(`${root}/output`), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
