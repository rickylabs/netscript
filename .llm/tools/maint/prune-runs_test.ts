import { assertEquals, assertRejects } from '@std/assert';
import { parseCliArgs, PIN_MARKER_FILE, pruneRuns } from './prune-runs.ts';

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const full = `${root}/${rel}`;
    const slash = full.lastIndexOf('/');
    if (slash > 0) await Deno.mkdir(full.slice(0, slash), { recursive: true });
    await Deno.writeTextFile(full, content);
  }
}

async function setFileAgeDays(path: string, now: Date, daysAgo: number): Promise<void> {
  const ts = new Date(now.getTime() - daysAgo * 86_400_000);
  await Deno.utime(path, ts, ts);
}

async function runGit(
  cwd: string,
  args: string[],
  env?: Record<string, string>,
): Promise<void> {
  const out = await new Deno.Command('git', {
    cwd,
    args,
    env,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (out.code !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed: ${new TextDecoder().decode(out.stderr).trim()}`,
    );
  }
}

Deno.test('maint:prune-runs enforces 30-day max retention, PINNED.md / RFC / symlink / near-miss protection, reference matchers, and fail-closed --apply', async () => {
  const root = await Deno.makeTempDir();
  const now = new Date('2026-12-25T12:00:00Z');
  try {
    await writeTree(root, {
      'rfcs/README.md':
        'Ignored meta index mentioning .llm/runs/old-mentioned-in-rfc-readme/notes.md\n',
      'rfcs/0099-sample.md':
        'Evidence in .llm/runs/old-cited-by-rfc/notes.md and in .llm/runs/old-cited-dot.\n',
      '.llm/harness/debt/arch-debt.md': [
        'Active ref: .llm/runs/old-blocked-by-debt/worklog.md',
        'Relative inline ref: [verdict](../../runs/old-blocked-by-rel-link/verdict.md#L10)',
        '> - [ref-id]: ../../runs/old-blocked-by-ref-def/notes.md',
        'Emphasized ref: _.llm/runs/old-blocked-by-emph_',
        'Brace ref: .llm/runs/old-brace-{a,b}/summary.md',
        'Glob ref: .llm/runs/old-glob-*/notes.md',
        'Archived GitHub link: https://github.com/rickylabs/netscript/blob/4135845140f3744f648f168841edcbacfcd28a1b/.llm/runs/old-expired/worklog.md',
        'Archived GitHub dir: https://github.com/rickylabs/netscript/tree/4135845140f3744f648f168841edcbacfcd28a1b/.llm/runs/old-expired/',
        'Archived git show ref: git show 413584514:.llm/runs/old-expired/plan.md',
        'Dangling ref: .llm/runs/already-gone/old.md',
      ].join('\n') + '\n',
      'Dockerfile': '# Reference in extensionless file: .llm/runs/old-blocked-by-dockerfile/a.md\n',
      'scripts/helper.py': '# .llm/runs/old-blocked-by-python/a.md\n',
      'docs/view.html': '<a href="../.llm/runs/old-blocked-by-html/report.md">Report</a>\n',
      '.llm/tools/helper.ts': "import '../runs/old-blocked-by-ts-import/mod.ts';\n",
      'AGENTS.md': 'Reference: .llm/runs/old-blocked-by-agents/notes.md\n',
      '.agents/rules/custom.mdc': 'Reference: .llm/runs/old-blocked-by-mdc/notes.md\n',
      '.llm/README.md': '# LLM\n',
      '.llm/2026-11-01-closeout.md': 'Loose note citing .llm/runs/old-blocked-by-loose/a.md\n',
      [`.llm/runs/old-pinned/${PIN_MARKER_FILE}`]: '# Pinned\n\nMajor feature reference.\n',
      '.llm/runs/old-pinned/notes.md': 'pinned notes',
      '.llm/runs/old-symlink-pinned/notes.md': 'symlink pinned notes',
      '.llm/runs/old-lowercase-pin/pinned.md': 'lowercase pin marker',
      '.llm/runs/old-nested-pin/sub/PINNED.md': 'nested pin marker',
      '.llm/runs/old-cited-by-rfc/notes.md': 'rfc evidence',
      '.llm/runs/old-cited-dot/notes.md': 'rfc dot evidence',
      '.llm/runs/old-blocked-by-debt/worklog.md': 'debt evidence',
      '.llm/runs/old-blocked-by-rel-link/verdict.md': 'relative inline link evidence',
      '.llm/runs/old-blocked-by-ref-def/notes.md': 'blockquoted list ref-def link evidence',
      '.llm/runs/old-blocked-by-emph/notes.md': 'markdown emphasis ref evidence',
      '.llm/runs/old-brace-a/summary.md': 'brace a',
      '.llm/runs/old-brace-b/summary.md': 'brace b',
      '.llm/runs/old-glob-one/notes.md': 'glob matched',
      '.llm/runs/old-blocked-by-dockerfile/a.md': 'dockerfile ref',
      '.llm/runs/old-blocked-by-python/a.md': 'python ref',
      '.llm/runs/old-blocked-by-html/report.md': 'html href ref',
      '.llm/runs/old-blocked-by-ts-import/mod.ts': 'export const x = 1;\n',
      '.llm/runs/old-blocked-by-agents/notes.md': 'agents ref',
      '.llm/runs/old-blocked-by-mdc/notes.md': 'mdc ref',
      '.llm/runs/old-blocked-by-loose/a.md': 'loose note ref',
      '.llm/runs/old-caller/notes.md': 'Follow-up to [callee](../old-callee/notes.md)\n',
      '.llm/runs/old-callee/notes.md': 'callee evidence',
      '.llm/runs/old-mentioned-in-rfc-readme/notes.md': 'readme mention',
      '.llm/runs/old-expired/worklog.md': 'safe to prune',
      '.llm/runs/bad name+plus/notes.md': 'unsupported dir name',
      '.llm/runs/recent-small/notes.md': 'recent small run',
      '.llm/runs/recent-kept/notes.md': 'recent kept run',
    });

    // Symlinked PINNED.md MUST protect the run from silent deletion.
    await Deno.symlink(
      `${root}/.llm/runs/old-pinned/${PIN_MARKER_FILE}`,
      `${root}/.llm/runs/old-symlink-pinned/${PIN_MARKER_FILE}`,
    );

    // Binary file containing a NUL byte plus a deceptive `.llm/runs/old-expired` string is skipped.
    const binPayload = new Uint8Array([
      0x7f,
      0x45,
      0x4c,
      0x46,
      0x00,
      ...new TextEncoder().encode('.llm/runs/old-expired/worklog.md'),
    ]);
    await Deno.writeFile(`${root}/sample.bin`, binPayload);

    const oldFiles = [
      `.llm/runs/old-pinned/${PIN_MARKER_FILE}`,
      '.llm/runs/old-pinned/notes.md',
      '.llm/runs/old-symlink-pinned/notes.md',
      '.llm/runs/old-lowercase-pin/pinned.md',
      '.llm/runs/old-nested-pin/sub/PINNED.md',
      '.llm/runs/old-cited-by-rfc/notes.md',
      '.llm/runs/old-cited-dot/notes.md',
      '.llm/runs/old-blocked-by-debt/worklog.md',
      '.llm/runs/old-blocked-by-rel-link/verdict.md',
      '.llm/runs/old-blocked-by-ref-def/notes.md',
      '.llm/runs/old-blocked-by-emph/notes.md',
      '.llm/runs/old-brace-a/summary.md',
      '.llm/runs/old-brace-b/summary.md',
      '.llm/runs/old-glob-one/notes.md',
      '.llm/runs/old-blocked-by-dockerfile/a.md',
      '.llm/runs/old-blocked-by-python/a.md',
      '.llm/runs/old-blocked-by-html/report.md',
      '.llm/runs/old-blocked-by-ts-import/mod.ts',
      '.llm/runs/old-blocked-by-agents/notes.md',
      '.llm/runs/old-blocked-by-mdc/notes.md',
      '.llm/runs/old-blocked-by-loose/a.md',
      '.llm/runs/old-caller/notes.md',
      '.llm/runs/old-callee/notes.md',
      '.llm/runs/old-mentioned-in-rfc-readme/notes.md',
      '.llm/runs/old-expired/worklog.md',
      '.llm/runs/bad name+plus/notes.md',
    ];
    for (const oldFile of oldFiles) await setFileAgeDays(`${root}/${oldFile}`, now, 45);
    for (const recent of ['.llm/runs/recent-small/notes.md', '.llm/runs/recent-kept/notes.md']) {
      await setFileAgeDays(`${root}/${recent}`, now, 5);
    }

    const dry = await pruneRuns({ root, maxAgeDays: 30, now });
    const byName = new Map(dry.directories.map((d) => [d.name, d]));
    assertEquals(byName.get('old-pinned')?.status, 'pinned');
    assertEquals(byName.get('old-symlink-pinned')?.status, 'pinned');
    assertEquals(byName.get('old-symlink-pinned')?.pinned, true);
    assertEquals(byName.get('old-lowercase-pin')?.pinWarnings.length, 1);
    assertEquals(byName.get('old-lowercase-pin')?.pruneCandidate, false);
    assertEquals(byName.get('old-nested-pin')?.pinWarnings.length, 1);
    assertEquals(byName.get('old-cited-by-rfc')?.status, 'rfc-cited');
    assertEquals(byName.get('old-cited-dot')?.status, 'rfc-cited');
    assertEquals(byName.get('old-mentioned-in-rfc-readme')?.status, 'expired');
    assertEquals(byName.get('old-mentioned-in-rfc-readme')?.activeInboundRefs, ['rfcs/README.md']);
    assertEquals(byName.get('old-expired')?.status, 'expired');
    assertEquals(byName.get('old-expired')?.activeInboundRefs, []);
    assertEquals(byName.get('old-blocked-by-emph')?.activeInboundRefs, [
      '.llm/harness/debt/arch-debt.md',
    ]);
    assertEquals(byName.get('old-brace-a')?.activeInboundRefs, ['.llm/harness/debt/arch-debt.md']);
    assertEquals(byName.get('old-brace-b')?.activeInboundRefs, ['.llm/harness/debt/arch-debt.md']);
    assertEquals(byName.get('old-glob-one')?.activeInboundRefs, ['.llm/harness/debt/arch-debt.md']);
    assertEquals(byName.get('old-blocked-by-dockerfile')?.activeInboundRefs, ['Dockerfile']);
    assertEquals(byName.get('old-blocked-by-python')?.activeInboundRefs, ['scripts/helper.py']);
    assertEquals(byName.get('old-blocked-by-html')?.activeInboundRefs, ['docs/view.html']);
    assertEquals(byName.get('old-blocked-by-ts-import')?.activeInboundRefs, [
      '.llm/tools/helper.ts',
    ]);
    assertEquals(byName.get('old-blocked-by-ref-def')?.activeInboundRefs, [
      '.llm/harness/debt/arch-debt.md',
    ]);
    assertEquals(dry.danglingRefs, [{
      runDir: 'already-gone',
      sources: ['.llm/harness/debt/arch-debt.md'],
    }]);

    // Dry-run rejects unknown or invalid confirmList entries rather than exiting 0.
    await assertRejects(
      () => pruneRuns({ root, now, confirmList: ['does-not-exist'] }),
      Error,
      'does not exist',
    );
    await assertRejects(
      () => pruneRuns({ root, now, confirmList: ['bad name+plus'] }),
      Error,
      'Invalid run directory name',
    );

    // --apply refuses symlinked pins, near-miss pins, RFC-cited, and all inbound-ref blocks.
    await assertRejects(() => pruneRuns({ root, apply: true, now }), Error, 'Operating Rule 7');
    await assertRejects(
      () => pruneRuns({ root, apply: true, now, confirmList: ['old-symlink-pinned'] }),
      Error,
      'pinned directory',
    );
    for (const nearMiss of ['old-lowercase-pin', 'old-nested-pin']) {
      await assertRejects(
        () => pruneRuns({ root, apply: true, now, confirmList: [nearMiss] }),
        Error,
        'near-miss pin marker',
      );
    }
    for (
      const blocked of [
        'old-blocked-by-emph',
        'old-brace-a',
        'old-glob-one',
        'old-blocked-by-dockerfile',
        'old-blocked-by-python',
        'old-blocked-by-html',
        'old-blocked-by-ts-import',
        'old-blocked-by-ref-def',
      ]
    ) {
      await assertRejects(
        () => pruneRuns({ root, apply: true, now, confirmList: [blocked] }),
        Error,
        'active inbound references',
      );
    }

    // Confirming BOTH cross-referenced runs + expired + an explicit active-window run succeeds.
    const applied = await pruneRuns({
      root,
      apply: true,
      now,
      confirmList: ['old-caller', 'old-callee', 'old-expired', 'recent-small'],
    });
    assertEquals(applied.deletedDirs, [
      'old-callee',
      'old-caller',
      'old-expired',
      'recent-small',
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('maint:prune-runs git integration: dirty protection, untracked RFCs, non-ASCII paths, unreadable files, nested --root, and CLI args', async () => {
  const root = await Deno.makeTempDir();
  const now = new Date('2026-12-25T12:00:00Z');
  const oldDate = '2026-10-01T12:00:00Z';
  const yesterdayDate = '2026-12-24T12:00:00Z';
  const oldEnv = { GIT_AUTHOR_DATE: oldDate, GIT_COMMITTER_DATE: oldDate };
  const yesterdayEnv = { GIT_AUTHOR_DATE: yesterdayDate, GIT_COMMITTER_DATE: yesterdayDate };

  try {
    await runGit(root, ['init']);
    await runGit(root, ['config', 'user.name', 'Test User']);
    await runGit(root, ['config', 'user.email', 'test@example.com']);

    await writeTree(root, {
      '.llm/runs/dirty-run/notes.md': 'old committed notes\n',
      '.llm/runs/unicode-run/résumé.md': 'initial unicode doc\n',
      '.llm/runs/untracked-rfc-run/notes.md': 'cited by untracked rfc\n',
      '.llm/runs/clean-expired/notes.md': 'clean expired run\n',
      'nested-sub/README.md': 'nested folder inside repo\n',
      'nested-sub/.llm/runs/sub-run/notes.md': 'nested run\n',
      'nested-sub/docs/ref.md': 'Ref: .llm/runs/sub-run/notes.md\n',
    });
    await runGit(root, ['add', '.llm/runs']);
    await runGit(root, ['commit', '-m', 'seed old runs'], oldEnv);

    // Update non-ASCII file yesterday, then follow with an older-dated commit (simulating cherry-pick/
    // merge timestamp inversion) so git log -z must NOT quote it away AND must pick the MAX date.
    await Deno.writeTextFile(`${root}/.llm/runs/unicode-run/résumé.md`, 'updated yesterday\n');
    await runGit(root, ['add', '.llm/runs/unicode-run/résumé.md']);
    await runGit(root, ['commit', '-m', 'update unicode doc'], yesterdayEnv);
    await Deno.writeTextFile(`${root}/.llm/runs/unicode-run/notes.md`, 'older cherry-pick\n');
    await runGit(root, ['add', '.llm/runs/unicode-run/notes.md']);
    await runGit(root, ['commit', '-m', 'older-dated commit'], oldEnv);

    // Modify committed file + add untracked file inside `dirty-run` (M1).
    await Deno.writeTextFile(`${root}/.llm/runs/dirty-run/notes.md`, 'uncommitted local work\n');
    await Deno.writeTextFile(`${root}/.llm/runs/dirty-run/untracked.md`, 'untracked draft\n');
    await setFileAgeDays(`${root}/.llm/runs/dirty-run/notes.md`, now, 0);
    await setFileAgeDays(`${root}/.llm/runs/dirty-run/untracked.md`, now, 0);

    // Add an UNTRACKED RFC citing `untracked-rfc-run` (M2).
    await writeTree(root, {
      'rfcs/0099-untracked.md': 'See .llm/runs/untracked-rfc-run/notes.md\n',
    });

    const dry = await pruneRuns({ root, maxAgeDays: 30, now });
    const byName = new Map(dry.directories.map((d) => [d.name, d]));

    // M1: dirty-run uses newer mtime (age 0, active-window, dirty=true) and is blocked from --apply.
    assertEquals(byName.get('dirty-run')?.dirty, true);
    assertEquals(byName.get('dirty-run')?.ageDays, 0);
    assertEquals(byName.get('dirty-run')?.status, 'active-window');
    assertEquals(byName.get('dirty-run')?.pruneCandidate, false);
    await assertRejects(
      () => pruneRuns({ root, apply: true, now, confirmList: ['dirty-run'] }),
      Error,
      'dirty directory',
    );

    // Minor 3: non-ASCII path updated yesterday gives age 1 (active-window, NOT expired).
    assertEquals(byName.get('unicode-run')?.ageDays, 1);
    assertEquals(byName.get('unicode-run')?.status, 'active-window');

    // M2: untracked RFC protects `untracked-rfc-run`.
    assertEquals(byName.get('untracked-rfc-run')?.status, 'rfc-cited');
    assertEquals(byName.get('untracked-rfc-run')?.rfcCitations, ['rfcs/0099-untracked.md']);
    await assertRejects(
      () => pruneRuns({ root, apply: true, now, confirmList: ['untracked-rfc-run'] }),
      Error,
      'RFC-cited directory',
    );

    // M2: nested untracked subfolder `--root` inside a git repo falls back to filesystem walk.
    const nested = await pruneRuns({ root: `${root}/nested-sub`, maxAgeDays: 30, now });
    assertEquals(nested.directories.length, 1);
    assertEquals(nested.directories[0].activeInboundRefs, ['docs/ref.md']);

    // M2: unreadable file fails closed on --apply (skip chmod check if running as root uid 0).
    if (Deno.uid() !== 0) {
      const secretRfc = `${root}/rfcs/0098-unreadable.md`;
      await Deno.writeTextFile(secretRfc, 'See .llm/runs/clean-expired/notes.md\n');
      await Deno.chmod(secretRfc, 0o000);
      try {
        const unreadDry = await pruneRuns({ root, maxAgeDays: 30, now });
        assertEquals(unreadDry.totals.unreadableFiles, 1);
        await assertRejects(
          () => pruneRuns({ root, apply: true, now, confirmList: ['clean-expired'] }),
          Error,
          'Unreadable repository file(s)',
        );
      } finally {
        await Deno.chmod(secretRfc, 0o644);
        await Deno.remove(secretRfc);
      }
    }

    // Clean committed expired run deletes cleanly via --apply.
    assertEquals(byName.get('clean-expired')?.status, 'expired');
    assertEquals(byName.get('clean-expired')?.dirty, false);
    const applied = await pruneRuns({ root, apply: true, now, confirmList: ['clean-expired'] });
    assertEquals(applied.deletedDirs, ['clean-expired']);

    // Minor 6: CLI validation fails loudly on missing/flag-like values and missing --root.
    await assertRejects(() => parseCliArgs(['--root', '--apply']), Error, "got flag '--apply'");
    await assertRejects(
      () => parseCliArgs(['--max-age-days', '--pretty']),
      Error,
      'Invalid --max-age-days',
    );
    await assertRejects(
      () => pruneRuns({ root: `${root}/does-not-exist`, now }),
      Error,
      'Invalid --root directory',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
