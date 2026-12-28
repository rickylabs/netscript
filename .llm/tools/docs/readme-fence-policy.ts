/**
 * Coverage floors and shrink-only ceilings for package and plugin README fences.
 *
 * READMEs are the JSR landing page for every published package, and their code fences were required
 * to exist (`check-readme-standard`) without ever being compiled: `docs:snippets` walks `docs/site`
 * only, and the JSDoc gate covers `@example` blocks in source, not `.md`. A README could therefore
 * name a dead specifier or a renamed symbol and stay green (#1924).
 *
 * Every value below is the exact measured census on `main` `4720596fc`, so the corpus can neither
 * shrink to manufacture a pass nor grow its failing set silently. Changing one is a one-line,
 * reviewable diff.
 *
 * Lowered by #1934, which repaired the debt the gate made visible rather than carrying it:
 * `typeErrors` 32→7, `failingReadmes` 7→5, `syntaxInvalid` 1→0. Closing the unterminated
 * four-backtick fence in `packages/mcp/README.md` also un-masked two blocks the aborted parse had
 * been hiding, so `tsLike` rose 72→73 and `checked` 71→73.
 *
 * Lowered again by #1939: `typeErrors` 7→5, `failingReadmes` 5→4, with no README text change.
 * `packages/fresh/README.md` imports the scaffolded app's own `@app/router.ts`; that alias now
 * resolves to the CLI's shipped router template, rendered with the CLI's renderer over route modules
 * produced by the scaffold's route generator (`app-router-support.ts`), so the support cannot drift
 * from what `netscript init` emits. That cleared its `TS2307` and the `TS18046` downstream of it.
 *
 * Ratcheted to zero failing READMEs and zero type errors after Wave 4A README remediation (PR
 * #3317): `readmes` 36→54, `tsLike` 73→193, `checked` 73→180 (with 13 explicitly documented
 * `no-check:<reason>` illustrative consumer-scaffold fences), `failingReadmes` 4→0, `typeErrors`
 * 5→0.
 */
export const README_FENCE_RATCHET = {
  /** Discovered `packages/*` and `plugins/*` READMEs. */
  minimumReadmes: 54,
  /** `ts`, `tsx` and `typescript` fences across them. */
  minimumTsLikeFences: 193,
  /** Fences actually submitted to the compiler. */
  minimumChecked: 180,
  /** Fences explicitly marked `no-check:<reason>` (shrink-only ceiling). */
  maximumExempt: 13,
  /** Fences tagged TypeScript whose body does not parse; `deno check` aborts the program on these. */
  maximumSyntaxInvalid: 0,
  /** READMEs carrying at least one type error. */
  maximumFailingReadmes: 0,
  /** Total type errors across the corpus. */
  maximumTypeErrors: 0,
} as const;

/** One README fence that could not be parsed as TypeScript. */
export interface ReadmeSyntaxFailure {
  readonly sourcePath: string;
  readonly codeStartLine: number;
}

/**
 * Census reported on every run, whether the gate passes or fails.
 *
 * `fences` counts every fenced block for context and deliberately carries **no floor**: this gate
 * polices TypeScript fences, so deleting a `bash` or `mermaid` block is out of its scope and does
 * not fail it. `exempt` carries a shrink-only `maximumExempt` ceiling alongside the
 * `minimumChecked` floor so new failing fences cannot be silenced with `no-check:` annotations.
 */
export interface ReadmeFenceCensus {
  readonly readmes: number;
  readonly fences: number;
  readonly tsLike: number;
  readonly exempt: number;
  readonly checked: number;
  readonly syntaxInvalid: number;
  readonly typeErrors: number;
  readonly failingReadmes: number;
  /**
   * The compiler reported a failure that this gate could not attribute to a type error in a checked
   * fence (for example a module-graph error such as an unknown `jsr:` export). Never expected;
   * failing on it stops an unreadable diagnostic shape from being silently swallowed, which is the
   * defect #1892 found in the sibling gate.
   */
  readonly unattributedFailure: boolean;
}

/** Preserve Deno's missing-module coalescing when entrypoints are checked independently. */
export function readmeFenceTypeErrorPaths(diagnostics: string): string[] {
  const errors = new Map<string, string>();
  for (const block of diagnostics.split(/(?=^TS\d+ \[ERROR\]:)/m)) {
    const header = /^(TS\d+) \[ERROR\]: ([^\n]+)/.exec(block);
    const location = /^\s+at file:\/\/([^\s:]+README\.md):(\d+):(\d+)/m.exec(block);
    if (!header || !location) continue;
    // The combined compiler reports a missing target once, even if several fences import it.
    // Other errors remain distinct by source location, including identical type mismatches.
    const identity = header[1] === 'TS2307' && header[2].startsWith('Cannot find module ')
      ? `${header[1]}:${header[2]}`
      : `${header[1]}:${header[2]}:${location[1]}:${location[2]}:${location[3]}`;
    errors.set(identity, location[1]);
  }
  return [...errors.values()];
}

/** Return every floor or ceiling violation, so a run reports all of them rather than the first. */
export function readmeFenceRatchetFailures(census: ReadmeFenceCensus): string[] {
  const failures: string[] = [];
  const floor = (actual: number, minimum: number, label: string) => {
    if (actual < minimum) failures.push(`${label} ${actual} < ${minimum}`);
  };
  const ceiling = (actual: number, maximum: number, label: string) => {
    if (actual > maximum) failures.push(`${label} ${actual} > ${maximum}`);
  };
  floor(census.readmes, README_FENCE_RATCHET.minimumReadmes, 'readmes');
  floor(census.tsLike, README_FENCE_RATCHET.minimumTsLikeFences, 'ts-like fences');
  floor(census.checked, README_FENCE_RATCHET.minimumChecked, 'checked');
  ceiling(census.exempt, README_FENCE_RATCHET.maximumExempt, 'exempt fences');
  ceiling(census.syntaxInvalid, README_FENCE_RATCHET.maximumSyntaxInvalid, 'syntax-invalid fences');
  ceiling(census.failingReadmes, README_FENCE_RATCHET.maximumFailingReadmes, 'failing readmes');
  ceiling(census.typeErrors, README_FENCE_RATCHET.maximumTypeErrors, 'type errors');
  if (census.unattributedFailure) {
    failures.push('compiler reported failure that no fence accounts for');
  }
  return failures;
}

/** Single-line census, printed on pass and fail alike so the deferred set stays visible. */
export function formatReadmeFenceCensus(
  census: ReadmeFenceCensus,
  verdict: 'PASS' | 'FAIL',
): string {
  return `readme fences: ${verdict} readmes=${census.readmes} fences=${census.fences} ` +
    `ts_like=${census.tsLike} exempt=${census.exempt} checked=${census.checked} ` +
    `syntax_invalid=${census.syntaxInvalid} type_errors=${census.typeErrors} ` +
    `failing_readmes=${census.failingReadmes} unattributed_failure=${census.unattributedFailure}`;
}
