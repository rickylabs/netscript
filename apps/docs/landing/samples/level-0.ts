// deno-fmt-ignore-file The line breaks of the region belong to the page.
import {
  type AuthenticatorPort,
  type AuthnRequest,
  type AuthnResult,
  type ContractPolicyContract,
  createContractAuthorizer,
  defineService,
  type DefineServiceOptions,
  type Principal,
  type ServiceRouter,
} from '@netscript/service';

declare const router: ServiceRouter;
declare const contract: ContractPolicyContract;
declare const db: NonNullable<DefineServiceOptions['db']>;
declare const apiKeys: { find(id: string | undefined): Promise<{ principal: Principal } | undefined> };

// #region sample
class ApiKeyAuthenticator implements AuthenticatorPort {
  async authenticate(request: AuthnRequest): Promise<AuthnResult> {
    const key = await apiKeys.find(request.header('x-api-key'));
    if (!key) return { ok: false, reason: 'unknown-key' };
    return { ok: true, principal: key.principal };
  }
}

await defineService(router, { //@trace rpc rest spec docs health cors log
  name: 'members',
  auth: {
    authn: { authenticator: new ApiKeyAuthenticator() }, //@authn
    authz: { authorizer: createContractAuthorizer(contract) }, //@authz
  },
  db, //@db
});
// #endregion
