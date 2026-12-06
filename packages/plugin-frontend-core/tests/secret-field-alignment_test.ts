/**
 * Alignment guard with the write-only secret field protocol shipped in `@netscript/fresh-ui`
 * (`resolveSecretFieldSubmission`). The import is type-only and targets a dependency-free types
 * module, so it adds nothing to this package's dependency graph or publish surface.
 */
import { assertEquals } from '@std/assert';
import type { SecretFieldSubmission as FreshUiSecretFieldSubmission } from '../../fresh-ui/src/runtime/secret-field/secret-field.types.ts';
import { SECRET_FIELD_SUBMISSION_MODES, type SecretFieldSubmission } from '../mod.ts';
import type { Equals } from './fixtures.ts';

const unionMatchesFreshUi: Equals<SecretFieldSubmission, FreshUiSecretFieldSubmission> = true;
const modesAreClosed: Equals<
  (typeof SECRET_FIELD_SUBMISSION_MODES)[number],
  SecretFieldSubmission['mode']
> = true;

Deno.test('SecretFieldSubmission: identical to the fresh-ui resolveSecretFieldSubmission union', () => {
  assertEquals([unionMatchesFreshUi, modesAreClosed], [true, true]);
  assertEquals([...SECRET_FIELD_SUBMISSION_MODES], [
    'keep',
    'replace',
    'clear',
    'unset',
    'invalid',
  ]);
});

Deno.test('SecretFieldSubmission: replace carries the value, invalid carries the reason, others carry nothing', () => {
  const samples: readonly SecretFieldSubmission[] = [
    { mode: 'keep' },
    { mode: 'replace', value: 'new-value' },
    { mode: 'clear' },
    { mode: 'unset' },
    { mode: 'invalid', reason: 'Clear action cannot carry a replacement secret value.' },
  ];
  assertEquals(samples.map((sample) => Object.keys(sample).sort().join(',')), [
    'mode',
    'mode,value',
    'mode',
    'mode',
    'mode,reason',
  ]);
});
