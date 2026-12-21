import {
  accessMeta,
  baseContract,
  type BaseContractOutputRoute,
  type BaseContractRoute,
  CursorPaginationInputSchema,
  type NetScriptAuthenticationRequirement,
  type NetScriptProcedureMeta,
  routeMeta,
  SuccessSchema,
} from '@netscript/contracts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true
  : false;
type Assert<T extends true> = T;

type BaseErrorMap = typeof baseContract['~orpc']['errorMap'];
type BaseMeta = typeof baseContract['~orpc']['meta'];

type _BaseMetaRemainsExact = Assert<Equal<BaseMeta, Record<PropertyKey, unknown>>>;

type InputOutputRoute = BaseContractRoute<
  typeof CursorPaginationInputSchema,
  typeof SuccessSchema
>;
type OutputRoute = BaseContractOutputRoute<typeof SuccessSchema>;

type _InputOutputRouteErrorsRemainExact = Assert<
  Equal<InputOutputRoute['~orpc']['errorMap'], BaseErrorMap>
>;
type _InputOutputRouteMetaRemainsExact = Assert<
  Equal<InputOutputRoute['~orpc']['meta'], Record<PropertyKey, unknown>>
>;
type _OutputRouteErrorsRemainExact = Assert<
  Equal<OutputRoute['~orpc']['errorMap'], BaseErrorMap>
>;
type _OutputRouteMetaRemainsExact = Assert<
  Equal<OutputRoute['~orpc']['meta'], Record<PropertyKey, unknown>>
>;

const publicMeta: NetScriptProcedureMeta = {
  access: {
    authentication: 'required',
    authorization: {
      scopes: ['items:read'],
      roles: ['operator'],
    },
  },
};

const authenticatedRoute: InputOutputRoute = baseContract
  .meta(routeMeta({ method: 'GET', path: '/items' }))
  .input(CursorPaginationInputSchema)
  .output(SuccessSchema)
  .meta(accessMeta(publicMeta.access!));

const validAuthentication: NetScriptAuthenticationRequirement = 'optional';
// @ts-expect-error TS2322: authentication accepts only the public NetScript literals.
const invalidAuthentication: NetScriptAuthenticationRequirement = 'sometimes';

baseContract.meta(accessMeta({
  authentication: 'none',
  authorization: { scopes: ['items:read'], roles: ['operator'] },
}));
// @ts-expect-error TS2322: access metadata must use the public object shape.
baseContract.meta(accessMeta('none'));
// @ts-expect-error TS2353: access metadata has no parallel public-policy vocabulary.
baseContract.meta(accessMeta({ public: true }));
// @ts-expect-error TS2339: declared scopes are immutable.
publicMeta.access?.authorization?.scopes?.push('items:write');

void authenticatedRoute;
void validAuthentication;
void invalidAuthentication;
