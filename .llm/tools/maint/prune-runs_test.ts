import { assertEquals, assertRejects } from '@std/assert';
import { pruneRuns } from './prune-runs.ts';

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const full = `${root}/${rel}`;
    const slash = full.lastIndexOf('/');
    if (slash > 0) await Deno.mkdir(full.slice(0, slash), { recursive: true });
    await Deno.writeTextFile(full, content);
  }
}

Deno.test('maint:prune-runs classifies citation-first tiers (incl. trailing punctuation), blocks retained-candidate/root/mdc refs, and enforces owner confirmation', async () => {
  const root = await Deno.makeTempDir();
  try {
    await writeTree(root, {
      // Unquoted trailing period in RFC citation MUST still promote fix-cited-dot to Tier 1!
      'rfcs/0099-sample.md':
        'Evidence in .llm/runs/fix-cited-by-rfc/notes.md and in .llm/runs/fix-cited-dot.\n',
      '.llm/harness/debt/arch-debt.md':
        'See .llm/runs/fix-blocked-by-debt/worklog.md and .llm/runs/already-gone/old.md\n',
      'AGENTS.md': 'Reference: .llm/runs/fix-blocked-by-agents/notes.md\n',
      '.agents/rules/custom.mdc': 'Reference: .llm/runs/fix-blocked-by-mdc/notes.md\n',
      '.llm/README.md': '# LLM\n',
      '.llm/2026-11-01-closeout.md': 'Loose note citing .llm/runs/fix-blocked-by-loose/a.md\n',
      '.llm/runs/fix-cited-by-rfc/notes.md': 'rfc evidence',
      '.llm/runs/fix-cited-dot/notes.md': 'rfc dot evidence',
      '.llm/runs/fix-blocked-by-debt/worklog.md': 'debt evidence',
      '.llm/runs/fix-blocked-by-agents/notes.md': 'agents ref',
      '.llm/runs/fix-blocked-by-mdc/notes.md': 'mdc ref',
      '.llm/runs/fix-blocked-by-loose/a.md': 'loose note ref',
      // Cross-candidate reference: fix-caller cites fix-callee.
      '.llm/runs/fix-caller/notes.md': 'Follow-up to .llm/runs/fix-callee/notes.md\n',
      '.llm/runs/fix-callee/notes.md': 'callee evidence',
      '.llm/runs/fix-safe-prune/worklog.md': 'safe to prune',
      '.llm/runs/release-0.0.10/summary.md': 'latest',
      '.llm/runs/release-0.0.9/summary.md': 'previous',
      '.llm/runs/release-0.0.7/summary.md': 'superseded',
      '.llm/runs/2026-12-20-custom-slice/notes.md': 'default keep',
    });

    const dry = await pruneRuns({ root, keepReleases: 2 });
    assertEquals(dry.mode, 'dry-run');
    const byName = new Map(dry.directories.map((d) => [d.name, d]));
    assertEquals(byName.get('fix-cited-by-rfc')?.tier, 'tier1-rfc');
    assertEquals(byName.get('fix-cited-dot')?.tier, 'tier1-rfc');
    assertEquals(byName.get('fix-blocked-by-agents')?.activeInboundRefs, ['AGENTS.md']);
    assertEquals(byName.get('fix-blocked-by-mdc')?.activeInboundRefs, ['.agents/rules/custom.mdc']);
    assertEquals(byName.get('fix-blocked-by-loose')?.activeInboundRefs, [
      '.llm/2026-11-01-closeout.md',
    ]);
    assertEquals(byName.get('fix-callee')?.crossCandidateRefs, ['.llm/runs/fix-caller/notes.md']);
    assertEquals(byName.get('release-0.0.7')?.supersededRelease, true);
    assertEquals(dry.danglingRefs, [{
      runDir: 'already-gone',
      sources: ['.llm/harness/debt/arch-debt.md'],
    }]);

    // Invalid keepReleases fails closed.
    await assertRejects(
      () => pruneRuns({ root, keepReleases: Number.NaN }),
      Error,
      'Invalid keepReleases',
    );
    await assertRejects(() => pruneRuns({ root, keepReleases: -1 }), Error, 'Invalid keepReleases');

    // --apply without --confirm-list fails closed.
    await assertRejects(() => pruneRuns({ root, apply: true }), Error, 'Operating Rule 7');
    // --apply refuses Tier 1 (including trailing-dot citation!).
    await assertRejects(
      () => pruneRuns({ root, apply: true, confirmList: ['fix-cited-dot'] }),
      Error,
      'Tier 1 RFC',
    );
    // --apply refuses deleting fix-callee while unconfirmed fix-caller is retained!
    await assertRejects(
      () => pruneRuns({ root, apply: true, confirmList: ['fix-callee'] }),
      Error,
      'fix-caller/notes.md',
    );
    // --apply refuses dirs referenced by AGENTS.md, .mdc, or loose .llm/*.md.
    for (const blocked of ['fix-blocked-by-agents', 'fix-blocked-by-mdc', 'fix-blocked-by-loose']) {
      await assertRejects(
        () => pruneRuns({ root, apply: true, confirmList: [blocked] }),
        Error,
        'active inbound references',
      );
    }

    // Confirming BOTH fix-caller and fix-callee together (plus safe candidates) succeeds!
    const applied = await pruneRuns({
      root,
      apply: true,
      confirmList: ['fix-caller', 'fix-callee', 'fix-safe-prune', 'release-0.0.7'],
    });
    assertEquals(applied.deletedDirs, [
      'fix-callee',
      'fix-caller',
      'fix-safe-prune',
      'release-0.0.7',
    ]);
    await Deno.stat(`${root}/.llm/runs/fix-blocked-by-debt/worklog.md`);
    await Deno.stat(`${root}/.llm/runs/2026-12-20-custom-slice/notes.md`);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
