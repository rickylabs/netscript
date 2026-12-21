/** Browser-safe metadata shared by contracts, services and clients. */
import { defineMeta } from '@orpc/contract';
import type { NetScriptProcedureMeta } from '../domain/procedure-meta.ts';

/** HTTP operation advertised by a contract. */
export interface ContractRoute {
  /** HTTP method. RPC only accepts GET for explicitly declared reads. */
  readonly method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'QUERY';
  /** OpenAPI path with optional parameter placeholders. */
  readonly path?: `/${string}`;
  /** Path segment applied to all nested operations. */
  readonly prefix?: `/${string}`;
  /** Stable OpenAPI operation identifier. */
  readonly operationId?: string;
  /** Operation summary. */
  readonly summary?: string;
  /** Operation description. */
  readonly description?: string;
  /** Whether the operation is deprecated. */
  readonly deprecated?: boolean;
  /** OpenAPI tags. */
  readonly tags?: readonly string[];
  /** HTTP success response status. */
  readonly successStatus?: number;
  /** OpenAPI success response description. */
  readonly successDescription?: string;
  /** Input envelope layout. */
  readonly inputStructure?: 'compact' | 'detailed';
  /** Output envelope layout. */
  readonly outputStructure?: 'compact' | 'detailed';
}

/** Procedure metadata storage. Use the typed readers to retrieve entries. */
export interface BaseContractMeta extends NetScriptProcedureMeta {
  /** Additional entries registered by metadata plugins. */
  [key: PropertyKey]: unknown;
}

/** Metadata plugin accepted by a contract or procedure builder. */
export interface ContractMetaPlugin<TName extends string> {
  /** Entry key. */
  readonly name: TName;
  /** Merge the entry with existing metadata. */
  readonly init?: (meta: BaseContractMeta) => BaseContractMeta;
}

/** A contract leaf or procedure exposing resolved metadata. */
export interface ContractMetaCarrier {
  /** Metadata entries read through oRPC's public procedure definition. */
  readonly '~orpc': { readonly meta: BaseContractMeta };
}

const [route, readRoute] = defineMeta('~openapi', (incoming: ContractRoute, current) => {
  if (!current) return incoming;
  const merged = { ...current, ...incoming };
  if (current.tags && incoming.tags) merged.tags = [...current.tags, ...incoming.tags];
  if (current.prefix && incoming.prefix) {
    merged.prefix = `/${
      [current.prefix, incoming.prefix].flatMap((path) => path.split('/')).filter(Boolean).join('/')
    }`;
  }
  return merged;
});

const [access, readAccess] = defineMeta(
  'access',
  (value: NonNullable<NetScriptProcedureMeta['access']>) => value,
);
const [policy, readPolicy] = defineMeta(
  'policy',
  (value: NonNullable<NetScriptProcedureMeta['policy']>) => value,
);

/** Describe an HTTP operation without loading the OpenAPI server in browser contracts. */
export const routeMeta: (value: ContractRoute) => ContractMetaPlugin<'~openapi'> = route;
/** Read the HTTP operation declared by a procedure. */
export const getRouteMeta: (procedure: ContractMetaCarrier) => ContractRoute | undefined =
  readRoute;
/** Set the complete access requirement for a procedure. */
export const accessMeta: (
  value: NonNullable<NetScriptProcedureMeta['access']>,
) => ContractMetaPlugin<'access'> = access;
/** Read a procedure's authentication and authorization requirements. */
export const getAccessMeta: (procedure: ContractMetaCarrier) => NetScriptProcedureMeta['access'] =
  readAccess;
/** Set a procedure's cache policy. */
export const policyMeta: (
  value: NonNullable<NetScriptProcedureMeta['policy']>,
) => ContractMetaPlugin<'policy'> = policy;
/** Read the policy declared by a procedure. */
export const getPolicyMeta: (procedure: ContractMetaCarrier) => NetScriptProcedureMeta['policy'] =
  readPolicy;
