import { assertEquals } from '@std/assert';
import {
  formatReadmeFenceCensus,
  README_FENCE_RATCHET,
  type ReadmeFenceCensus,
  readmeFenceRatchetFailures,
  readmeFenceTypeErrorPaths,
} from './readme-fence-policy.ts';

const baseline: ReadmeFenceCensus = {
  readmes: README_FENCE_RATCHET.minimumReadmes,
  fences: 323,
  tsLike: README_FENCE_RATCHET.minimumTsLikeFences,
  exempt: 13,
  checked: README_FENCE_RATCHET.minimumChecked,
  syntaxInvalid: README_FENCE_RATCHET.maximumSyntaxInvalid,
  typeErrors: README_FENCE_RATCHET.maximumTypeErrors,
  failingReadmes: README_FENCE_RATCHET.maximumFailingReadmes,
  unattributedFailure: false,
};

Deno.test('independent checks coalesce one missing module without masking a different missing target', () => {
  const missing = (target: string, line: number) =>
    `TS2307 [ERROR]: Cannot find module '${target}'.\n    at file://packages/sdk/README.md:${line}:1\n`;
  assertEquals(
    readmeFenceTypeErrorPaths(
      missing('orders.ts', 10) + missing('orders.ts', 20) + missing('new-missing.ts', 30),
    ),
    ['packages/sdk/README.md', 'packages/sdk/README.md'],
  );
});

Deno.test('type errors retain distinct locations and dependency failures cannot borrow README provenance', () => {
  const mismatch = (path: string, line: number) =>
    `TS2322 [ERROR]: Type 'number' is not assignable to type 'string'.\n    at file://${path}:${line}:1\n`;
  assertEquals(
    readmeFenceTypeErrorPaths(
      mismatch('packages/dependency/mod.ts', 1) +
        mismatch('packages/sdk/README.md', 10) +
        mismatch('packages/sdk/README.md', 20) +
        mismatch('packages/sdk/README.md', 20),
    ),
    ['packages/sdk/README.md', 'packages/sdk/README.md'],
  );
});

Deno.test('unmapped bare imports remain distinct at different fence locations', () => {
  const unmapped = (line: number) =>
    'TS2307 [ERROR]: Import "@example/contracts" not a dependency and not in import map ' +
    `from "file://packages/sdk/README.md"\n    at file://packages/sdk/README.md:${line}:1\n`;
  assertEquals(
    readmeFenceTypeErrorPaths(unmapped(10) + unmapped(20) + unmapped(20)),
    ['packages/sdk/README.md', 'packages/sdk/README.md'],
  );
});

Deno.test('the measured baseline passes and every ceiling sits at its exact census', () => {
  assertEquals(readmeFenceRatchetFailures(baseline), []);
});

Deno.test('one more type error, or one more failing README, fails the ratchet', () => {
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, typeErrors: baseline.typeErrors + 1 }),
    ['type errors 1 > 0'],
  );
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, failingReadmes: baseline.failingReadmes + 1 }),
    ['failing readmes 1 > 0'],
  );
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, syntaxInvalid: baseline.syntaxInvalid + 1 }),
    ['syntax-invalid fences 1 > 0'],
  );
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, exempt: baseline.exempt + 1 }),
    ['exempt fences 14 > 13'],
  );
});

Deno.test('the corpus cannot shrink to manufacture a pass', () => {
  // Deleting a README, dropping its fences, or excluding blocks from the compiler each undershoot a
  // floor — otherwise the cheapest way to go green would be to stop checking things.
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, readmes: baseline.readmes - 1 }),
    ['readmes 53 < 54'],
  );
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, tsLike: baseline.tsLike - 1 }),
    ['ts-like fences 192 < 193'],
  );
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, checked: baseline.checked - 1 }),
    ['checked 179 < 180'],
  );
});

Deno.test('every violation is reported, not just the first', () => {
  assertEquals(
    readmeFenceRatchetFailures({
      ...baseline,
      readmes: 1,
      typeErrors: 99,
      failingReadmes: 30,
    }),
    ['readmes 1 < 54', 'failing readmes 30 > 0', 'type errors 99 > 0'],
  );
});

Deno.test('the census line is printed on pass and fail alike', () => {
  assertEquals(
    formatReadmeFenceCensus(baseline, 'PASS'),
    'readme fences: PASS readmes=54 fences=323 ts_like=193 exempt=13 checked=180 ' +
      'syntax_invalid=0 type_errors=0 failing_readmes=0 unattributed_failure=false',
  );
  assertEquals(formatReadmeFenceCensus(baseline, 'FAIL').startsWith('readme fences: FAIL'), true);
});

Deno.test('a compiler failure no fence accounts for is reported, not passed over', () => {
  // The sibling gate's #1892 defect in miniature: a diagnostic shape the checker cannot read must
  // fail rather than slip through as "no type errors found".
  assertEquals(
    readmeFenceRatchetFailures({ ...baseline, unattributedFailure: true }),
    ['compiler reported failure that no fence accounts for'],
  );
});
