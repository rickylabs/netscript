import { assertEquals } from '@std/assert';
import {
  checkRunArtifacts,
  isCompiledBinary,
  MAX_GENERAL_RUN_FILE_BYTES,
  MAX_LOG_RUN_FILE_BYTES,
  MAX_MEDIA_RUN_FILE_BYTES,
} from './check-run-artifacts.ts';

async function git(cwd: string, ...args: string[]): Promise<string> {
  const out = await new Deno.Command('git', {
    cwd,
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stderr = new TextDecoder().decode(out.stderr);
  assertEquals(out.code, 0, `git ${args.join(' ')} failed: ${stderr}`);
  return new TextDecoder().decode(out.stdout).trim();
}

async function initRepo(): Promise<string> {
  const dir = await Deno.makeTempDir();
  await git(dir, 'init', '-b', 'main');
  await git(dir, 'config', 'user.email', 'test@acme.example');
  await git(dir, 'config', 'user.name', 'Test User');
  await Deno.mkdir(`${dir}/.llm/runs/legacy`, { recursive: true });
  await Deno.writeTextFile(`${dir}/.llm/README.md`, '# LLM\n');
  // Pre-existing oversized text file, pre-existing run test, and symlink in base commit.
  await Deno.writeFile(
    `${dir}/.llm/runs/legacy/large.txt`,
    new Uint8Array(MAX_GENERAL_RUN_FILE_BYTES + 1024).fill(0x61),
  );
  await Deno.writeTextFile(
    `${dir}/.llm/runs/legacy/existing_test.ts`,
    'Deno.test("legacy", () => {});\n',
  );
  await Deno.writeTextFile(`${dir}/.llm/runs/legacy/helper.ts`, 'export const h = 1;\n');
  await Deno.symlink('large.txt', `${dir}/.llm/runs/legacy/screen.png`);
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-m', 'base');
  return dir;
}

Deno.test('F-24: binary magic detection flags ELF/Mach-O/Wasm/PE and allows plain text starting with MZ', () => {
  assertEquals(isCompiledBinary('a', new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02])), true);
  assertEquals(isCompiledBinary('b', new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01])), true);
  assertEquals(isCompiledBinary('c', new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07])), true);
  assertEquals(isCompiledBinary('d.wasm', new Uint8Array([0x20, 0x20])), true);
  const pe = new Uint8Array(128);
  pe[0] = 0x4d;
  pe[1] = 0x5a;
  pe[60] = 0x40;
  pe[64] = 0x50;
  pe[65] = 0x45;
  pe[66] = 0x00;
  pe[67] = 0x00;
  assertEquals(isCompiledBinary('e', pe), true);
  // Plain ASCII prose starting with "MZ" must NOT false-positive.
  const plain = new TextEncoder().encode(
    'MZ is a two-letter prefix in a normal markdown report that continues with plain ASCII text.',
  );
  assertEquals(isCompiledBinary('notes.md', plain), false);
});

Deno.test('F-24: accepts clean run markdown, .llm/README.md edits, and shrinking pre-existing oversized files', async () => {
  const dir = await initRepo();
  try {
    const base = await git(dir, 'rev-parse', 'HEAD');
    await Deno.mkdir(`${dir}/.llm/runs/slice-ok`, { recursive: true });
    await Deno.writeTextFile(`${dir}/.llm/runs/slice-ok/plan.md`, '# Plan\nClean notes.\n');
    await Deno.writeTextFile(`${dir}/.llm/README.md`, '# LLM updated\n');
    // Shrink pre-existing oversized file (still > 500 KiB, but smaller than base -> allowed).
    await Deno.writeFile(
      `${dir}/.llm/runs/legacy/large.txt`,
      new Uint8Array(MAX_GENERAL_RUN_FILE_BYTES + 512).fill(0x61),
    );
    // Plain edit to pre-existing run test (stays M, did not become a test) -> allowed.
    await Deno.writeTextFile(
      `${dir}/.llm/runs/legacy/existing_test.ts`,
      '// updated note\nDeno.test("legacy", () => {});\n',
    );
    await git(dir, 'add', '.');
    await git(dir, 'commit', '-m', 'clean update');

    const report = await checkRunArtifacts({ root: dir, base, env: {} });
    assertEquals(report.ok, true, JSON.stringify(report.findings));
    assertEquals(report.checkedFiles, 4);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('F-24 negative control: blocks binaries, oversized media/logs/files, run tests, growing legacy files, loose root .llm/*.md, and missing PR base SHA', async () => {
  const dir = await initRepo();
  try {
    const base = await git(dir, 'rev-parse', 'HEAD');
    await Deno.mkdir(`${dir}/.llm/runs/bad-slice`, { recursive: true });
    // 1. ELF binary
    await Deno.writeFile(
      `${dir}/.llm/runs/bad-slice/tool`,
      new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]),
    );
    // 2. Oversized PNG (> 100 KiB)
    await Deno.writeFile(
      `${dir}/.llm/runs/bad-slice/screen.png`,
      new Uint8Array(MAX_MEDIA_RUN_FILE_BYTES + 10).fill(0x20),
    );
    // 3. Oversized JSONL (> 200 KiB)
    await Deno.writeFile(
      `${dir}/.llm/runs/bad-slice/events.jsonl`,
      new Uint8Array(MAX_LOG_RUN_FILE_BYTES + 10).fill(0x7b),
    );
    // 4. Oversized general file (> 500 KiB)
    await Deno.writeFile(
      `${dir}/.llm/runs/bad-slice/dump.txt`,
      new Uint8Array(MAX_GENERAL_RUN_FILE_BYTES + 10).fill(0x62),
    );
    // 5. New test file under .llm/runs/
    await Deno.writeTextFile(
      `${dir}/.llm/runs/bad-slice/probe_test.ts`,
      'Deno.test("nope", () => {});\n',
    );
    // 6. Growing pre-existing oversized file
    await Deno.writeFile(
      `${dir}/.llm/runs/legacy/large.txt`,
      new Uint8Array(MAX_GENERAL_RUN_FILE_BYTES + 2048).fill(0x61),
    );
    // 7. Loose root .llm/*.md
    await Deno.writeTextFile(`${dir}/.llm/2026-12-25-closeout.md`, '# Loose note\n');
    // 8. Typechange ('T'): replace symlink with an oversized regular PNG (>100 KiB).
    await Deno.remove(`${dir}/.llm/runs/legacy/screen.png`);
    await Deno.writeFile(
      `${dir}/.llm/runs/legacy/screen.png`,
      new Uint8Array(MAX_MEDIA_RUN_FILE_BYTES + 2048).fill(0x89),
    );
    // 9. Rename a non-test file into a *_test.ts file (becomes a test -> caught as A).
    await Deno.rename(
      `${dir}/.llm/runs/legacy/helper.ts`,
      `${dir}/.llm/runs/legacy/helper_test.ts`,
    );

    await git(dir, 'add', '.');
    await git(dir, 'commit', '-m', 'violations');

    const report = await checkRunArtifacts({ root: dir, base, env: {} });
    assertEquals(report.ok, false);
    const byPath = new Map(report.findings.map((f) => [f.path, f.rule]));
    assertEquals(byPath.get('.llm/runs/bad-slice/tool'), 'F-24:binary-artifact');
    assertEquals(byPath.get('.llm/runs/bad-slice/screen.png'), 'F-24:size-limit');
    assertEquals(byPath.get('.llm/runs/bad-slice/events.jsonl'), 'F-24:size-limit');
    assertEquals(byPath.get('.llm/runs/bad-slice/dump.txt'), 'F-24:size-limit');
    assertEquals(byPath.get('.llm/runs/bad-slice/probe_test.ts'), 'F-24:run-test-file');
    assertEquals(byPath.get('.llm/runs/legacy/large.txt'), 'F-24:size-limit');
    assertEquals(byPath.get('.llm/2026-12-25-closeout.md'), 'F-24:loose-llm-root-md');
    assertEquals(byPath.get('.llm/runs/legacy/screen.png'), 'F-24:size-limit');
    assertEquals(byPath.get('.llm/runs/legacy/helper_test.ts'), 'F-24:run-test-file');

    // Pull request event with missing GITHUB_BASE_SHA must fail closed.
    const missingBase = await checkRunArtifacts({
      root: dir,
      env: { GITHUB_EVENT_NAME: 'pull_request' },
    });
    assertEquals(missingBase.ok, false);
    assertEquals(missingBase.findings[0]?.rule, 'F-24:base-resolution');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
