// deno-fmt-ignore-file The line breaks of the region belong to the page.
import {
  type AuthenticatorPort,
  type ContractPolicyContract,
  createContractAuthorizer,
  defineService,
  type DefineServiceOptions,
  type ServiceRouter,
} from '@netscript/service';

declare const router: ServiceRouter;
declare const authenticator: AuthenticatorPort;
declare const contract: ContractPolicyContract;
declare const db: NonNullable<DefineServiceOptions['db']>;

// #region sample
await defineService(router, { //@trace rpc rest spec docs health cors log
  name: 'members',
  auth: {
    authn: { authenticator }, //@authn
    authz: { authorizer: createContractAuthorizer(contract) }, //@authz
  },
  db, //@db
});
// #endregion
