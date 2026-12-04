import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@^1';
import { runLibraryCommand } from '../cli.ts';
import { writePublication } from '../src/publication.ts';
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
        args: ['run', '--frozen', '--allow-read', '--allow-write', cli.href, ...args],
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

Deno.test('publication refuses unsafe files before mkdir and rolls back a later failure without overwrites', async () => {
  const root = await Deno.makeTempDir();
  try {
    const output = `${root}/output`;
    const signal = new AbortController().signal;
    await assertRejects(
      () => writePublication(output, { '../escape.json': '{}' }, signal),
      Error,
      'Invalid publication filenames',
    );
    await assertRejects(() => Deno.stat(output), Deno.errors.NotFound);
    const failure = {
      'a.json': '{}',
      get 'b.json'(): string {
        throw new Error('Injected output failure');
      },
    };
    await assertRejects(
      () => writePublication(output, failure, signal),
      Error,
      'Injected output failure',
    );
    await assertRejects(() => Deno.stat(output), Deno.errors.NotFound);
    await writePublication(output, { 'a.json': 'original' }, signal);
    await assertRejects(
      () => writePublication(output, { 'a.json': 'replacement' }, signal),
      Deno.errors.AlreadyExists,
    );
    assertEquals(await Deno.readTextFile(`${output}/a.json`), 'original');
    const symTarget = `${root}/sym-target`;
    await Deno.mkdir(symTarget);
    await Deno.mkdir(`${symTarget}/sub`);
    await Deno.symlink(symTarget, `${root}/sym-link`);
    await assertRejects(
      () => writePublication(`${root}/sym-link/out`, { 'a.json': '{}' }, signal),
      Error,
      'symlinked publication ancestor',
    );
    await assertRejects(() => Deno.stat(`${symTarget}/out`), Deno.errors.NotFound);
    await assertRejects(
      () => writePublication(`${root}/sym-link/sub/out`, { 'a.json': '{}' }, signal),
      Error,
      'symlinked publication ancestor',
    );
    await assertRejects(() => Deno.stat(`${symTarget}/sub/out`), Deno.errors.NotFound);
    const guarded = `${root}/guarded`;
    const foreignBlocked = {
      'a.json': '{}',
      get 'b.json'(): string {
        Deno.writeTextFileSync(`${guarded}/foreign.txt`, 'keep');
        throw new Error('Injected rollback guard failure');
      },
    };
    await assertRejects(
      () => writePublication(guarded, foreignBlocked, signal),
      AggregateError,
      'rollback aborted',
    );
    assertEquals(await Deno.readTextFile(`${guarded}/foreign.txt`), 'keep');
    await assertRejects(() => Deno.stat(`${guarded}/a.json`), Deno.errors.NotFound);
    const sameNameDir = `${root}/same-name-collision`;
    const sameNameCollision = {
      'a.json': 'ours',
      get 'b.json'(): string {
        Deno.writeTextFileSync(`${sameNameDir}/b.json`, 'foreign-content');
        return 'ours';
      },
    };
    await assertRejects(
      () => writePublication(sameNameDir, sameNameCollision, signal),
      AggregateError,
      'rollback aborted',
    );
    assertEquals(await Deno.readTextFile(`${sameNameDir}/b.json`), 'foreign-content');
    await assertRejects(() => Deno.stat(`${sameNameDir}/a.json`), Deno.errors.NotFound);
    const victimDir = `${root}/victim-dir`;
    await Deno.mkdir(victimDir);
    await Deno.writeTextFile(`${victimDir}/a.json`, 'victim-data');
    const swappedDest = `${root}/swapped-dest`;
    const swapDest = {
      'a.json': 'ours',
      get 'b.json'(): string {
        Deno.renameSync(swappedDest, `${swappedDest}-moved`);
        Deno.symlinkSync(victimDir, swappedDest);
        return 'should-not-write';
      },
    };
    await assertRejects(
      () => writePublication(swappedDest, swapDest, signal),
      AggregateError,
      'rollback aborted',
    );
    assertEquals(await Deno.readTextFile(`${victimDir}/a.json`), 'victim-data');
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
    await assertRejects(
      () => writePublication(`${swappableParent}/child`, swapParent, signal),
      AggregateError,
      'rollback aborted',
    );
    assertEquals(await Deno.readTextFile(`${victimParent}/child/a.json`), 'victim-parent-data');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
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
