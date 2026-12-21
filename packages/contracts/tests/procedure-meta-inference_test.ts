// This test reaches into src/ because only the private real error-map value exercises inference.
import { getPolicyMeta, policyMeta } from '@netscript/contracts';
import type { BaseContractErrors, BaseContractMeta } from '@netscript/contracts';
import { oc } from '@orpc/contract';
import { commonErrorMap } from '../src/application/contract-primitives.ts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true
  : false;
type Assert<T extends true> = T;

const inferredBaseContract = oc.meta(policyMeta({ cache: 'force-cache' })).errors(commonErrorMap);

type InferredBaseMeta = typeof inferredBaseContract['~orpc']['meta'];
type InferredBaseErrors = typeof inferredBaseContract['~orpc']['errorMap'];
// v2 stores plugin entries in a generic map. The public reader provides the typed policy.
const policy = getPolicyMeta(inferredBaseContract);
type _PolicyRemainsExact = Assert<Equal<typeof policy, BaseContractMeta['policy']>>;
type _InferredBaseMetaRemainsExact = Assert<Equal<InferredBaseMeta, Record<PropertyKey, unknown>>>;
type _InferredBaseErrorsRemainExact = Assert<Equal<InferredBaseErrors, BaseContractErrors>>;

Deno.test('unannotated base contract preserves the exact metadata and error-map types', () => {});
