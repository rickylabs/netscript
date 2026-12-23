// deno-fmt-ignore-file The line breaks of the region belong to the page.
import {
  type AuthenticatorPort,
  type ContractPolicyContract,
  createContractAuthorizer,
  createService,
  type DefineServiceOptions,
  type ServiceRouter,
} from '@netscript/service';

declare const router: ServiceRouter;
declare const authenticator: AuthenticatorPort;
declare const contract: ContractPolicyContract;
declare const db: NonNullable<DefineServiceOptions['db']>;

// #region sample
await createService(router, { name: 'members' }) //@trace
  .withRPC() //@rpc rest
  .withOpenAPI({ title: 'Members' }) //@spec
  .withDocs() //@docs
  .withHealth() //@health
  .withCors({ origin: 'https://acme.example' }) //@cors
  .withLogger() //@log
  .withAuthn({ authenticator }) //@authn
  .withAuthz({ //@authz
    authorizer: createContractAuthorizer(contract),
  })
  .withDatabase(db) //@db
  .serve();
// #endregion
