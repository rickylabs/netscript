/**
 * Contract traversal and projection-path matching shared by the contract-policy authorizers.
 *
 * A procedure is served on two projections: the RPC mount (by router path) and the OpenAPI mount
 * (by `route.path`, or by the router path when the contract declares none, with oRPC's default
 * method). The index selects the procedure the same way oRPC's handlers do, so a policy declared
 * on a procedure cannot be bypassed through the projection or route that was not considered:
 *
 * - it matches the undecoded request pathname and strips mounts exactly as the oRPC handlers do;
 * - RPC paths use the same encoding and normalization as the RPC matcher.
 * - OpenAPI uses the same template router as the upstream matcher, including its precedence
 *   for static segments, parameters and multi-segment captures.
 *
 * @module
 */

import { Router } from '@openapi-spec/router';
import { mergeHttpPath, normalizeHttpPath, pathToHttpPath } from '@orpc/shared';
import { Lazy } from '@orpc/server';
import { isWithinPrefix, normalizePath } from './contract-path.ts';
import type {
  ContractPolicyBindingOptions,
  ContractPolicyContract,
  ProcedureAccessPolicy,
  ProcedurePolicyRequest,
} from './contract-policy.ts';
import { joinMountPattern } from './stream-endpoint-policy.ts';

const OPTIONAL_AUTHENTICATION_ERROR =
  '[netscript.service.contract-policy] optional authentication is unsupported';
const UNKNOWN_AUDIENCE_ERROR = '[netscript.service.contract-policy] unsupported audience';
const PUBLIC_INTERNAL_ERROR =
  '[netscript.service.contract-policy] an internal audience cannot be anonymous';
const AMBIGUOUS_ROUTE_ERROR =
  '[netscript.service.contract-policy] procedures with different access share an OpenAPI route';

type ContractProcedure = Extract<
  ContractPolicyContract,
  { readonly '~orpc': { readonly meta: { readonly access?: object } } }
>;

/** One contract procedure with its normalized policy and OpenAPI projection. */
export interface IndexedProcedure {
  /** Router path segments, which are also the RPC projection path. */
  readonly routerPath: readonly string[];
  /** OpenAPI method, defaulted exactly as oRPC does. */
  readonly restMethod: string;
  /** OpenAPI route template relative to the API mount, derived exactly as oRPC does. */
  readonly restPattern: `/${string}`;
  /** Normalized access policy, or undefined when the procedure declares no access metadata. */
  readonly policy: ProcedureAccessPolicy | undefined;
}

/** Bound lookup from a request to the contract procedure it reaches. */
export interface ProcedureIndex {
  /** Returns the procedure the oRPC handlers execute for a request, or undefined for none. */
  find(request: ProcedurePolicyRequest): IndexedProcedure | undefined;
  /**
   * Returns an internal procedure whose OpenAPI path the request reaches with a method oRPC does
   * not serve, even after HEAD falls back to GET. Consulted only after dispatch misses, so such
   * requests fail closed toward the internal procedure.
   */
  findInternalGuard(request: ProcedurePolicyRequest): IndexedProcedure | undefined;
  /** Reports whether the RPC mount or any OpenAPI route (any method) already serves a path. */
  claims(path: string): boolean;
  /** Mounted oRPC OpenAPI routes and RPC mount prefixes for symmetric stream-overlap checks. */
  readonly overlapPatterns: readonly { readonly label: string; readonly pattern: string }[];
}

/**
 * Traverses a contract once and normalizes every procedure's access metadata.
 *
 * @throws {Error} When a procedure declares optional authentication, an unknown audience, or an
 *   anonymous internal audience, or when procedures with different access share one OpenAPI route
 *   (oRPC would then select by router key order, which the contract cannot see).
 */
export function compileProcedures(contract: ContractPolicyContract): readonly IndexedProcedure[] {
  const procedures: IndexedProcedure[] = [];
  traverseContract(contract, [], (procedure, routerPath) => {
    const route = readProperty(procedure['~orpc'].meta, '~openapi');
    const path = readHttpPath(route, 'path') ?? pathToHttpPath(routerPath);
    const prefix = readHttpPath(route, 'prefix');
    procedures.push({
      routerPath,
      restMethod: readStringProperty(route, 'method') ?? 'POST',
      restPattern: prefix ? mergeHttpPath(prefix, path) : path,
      policy: normalizePolicy(procedure, routerPath),
    });
  });
  assertUnambiguousRoutes(procedures);
  return Object.freeze(procedures);
}

/** Binds compiled procedures to the service's actual projection mounts. */
export function bindProcedureIndex(
  procedures: readonly IndexedProcedure[],
  binding: ContractPolicyBindingOptions,
): ProcedureIndex {
  // The RPC handlers are registered for the primary mount first, then each distinct alias.
  const rpcMounts = [...new Set([binding.rpcPath, ...(binding.rpcAliases ?? [])])]
    .map(toMountPrefix);
  const apiMount = toMountPrefix(binding.apiPath);
  const rpcProcedures = new Map<string, IndexedProcedure>(
    procedures.map((procedure) => [pathToHttpPath(procedure.routerPath), procedure]),
  );
  const restRoutes = new Router<IndexedProcedure>();
  const anyMethodRoutes = new Router<IndexedProcedure>();
  const internalRoutes = new Router<IndexedProcedure>();
  const overlapPatterns: Array<{ readonly label: string; readonly pattern: string }> = [];
  for (const mount of rpcMounts) {
    overlapPatterns.push({ label: 'RPC mount', pattern: joinMountPattern(mount, '/**') });
  }
  for (const deprecated of binding.deprecatedRpcRoutes ?? []) {
    overlapPatterns.push({
      label: 'deprecated RPC mount',
      pattern: joinMountPattern(toMountPrefix(deprecated.pathPrefix), '/**'),
    });
  }
  for (const procedure of procedures) {
    restRoutes.add(procedure.restMethod, procedure.restPattern, procedure);
    anyMethodRoutes.add('', procedure.restPattern, procedure);
    overlapPatterns.push({
      label: `oRPC procedure ${procedure.routerPath.join('.')}`,
      pattern: joinMountPattern(apiMount, procedure.restPattern),
    });
    if (procedure.policy?.audience === 'internal') {
      internalRoutes.add('', procedure.restPattern, procedure);
    }
  }

  return Object.freeze({
    overlapPatterns: Object.freeze(overlapPatterns),
    claims(path: string): boolean {
      const rpcPathname = remapDeprecatedRpcPath(path, binding);
      if (rpcMounts.some((mount) => stripMount(rpcPathname, mount) !== undefined)) return true;
      const relative = stripMount(path, apiMount);
      return relative !== undefined && anyMethodRoutes.match('', relative) !== undefined;
    },

    find(request: ProcedurePolicyRequest): IndexedProcedure | undefined {
      const rpcPathname = remapDeprecatedRpcPath(request.path, binding);
      for (const mount of rpcMounts) {
        const relative = stripMount(rpcPathname, mount);
        const procedure = relative === undefined
          ? undefined
          : rpcProcedures.get(relative) ?? rpcProcedures.get(normalizeHttpPath(relative));
        if (procedure) return procedure;
      }

      // An RPC miss falls through to the OpenAPI handler, whose mount usually encloses RPC.
      const relative = stripMount(request.path, apiMount);
      if (relative === undefined) return undefined;
      // HeadMethodHandlerPlugin tries an explicit HEAD route before repeating GET routing.
      const match = restRoutes.match(request.method, relative);
      return match?.data ??
        (request.method === 'HEAD' ? restRoutes.match('GET', relative)?.data : undefined);
    },

    findInternalGuard(request: ProcedurePolicyRequest): IndexedProcedure | undefined {
      const relative = stripMount(request.path, apiMount);
      return relative === undefined ? undefined : internalRoutes.match('', relative)?.data;
    },
  });
}

/** Rejects contracts where oRPC's choice between same-route procedures would decide access. */
function assertUnambiguousRoutes(procedures: readonly IndexedProcedure[]): void {
  const routes = new Map<string, IndexedProcedure>();
  for (const procedure of procedures) {
    // The template matcher ignores parameter names and one trailing slash.
    const key = `${procedure.restMethod} ${
      procedure.restPattern.replace(/\{(\+?)[\w-]+\}/g, '{$1}').replace(/\/$/, '')
    }`;
    const existing = routes.get(key);
    if (existing && !samePolicy(existing.policy, procedure.policy)) {
      throw new Error(
        `${AMBIGUOUS_ROUTE_ERROR}: ${existing.routerPath.join('.')}, ${
          procedure.routerPath.join('.')
        }`,
      );
    }
    routes.set(key, existing ?? procedure);
  }
}

function samePolicy(
  left: ProcedureAccessPolicy | undefined,
  right: ProcedureAccessPolicy | undefined,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Normalizes a mount path the way the oRPC handlers normalize their `prefix` option. */
function toMountPrefix(path: string): string {
  return path.replace(/\/$/, '');
}

/**
 * Returns the handler-relative path oRPC matches for a mount, or undefined outside the mount.
 * Mirrors the oRPC standard handlers: a prefix check on the undecoded pathname, removal of the
 * prefix, then one leading and one trailing slash trimmed.
 */
function stripMount(pathname: string, mount: string): `/${string}` | undefined {
  if (mount && !pathname.startsWith(`${mount}/`) && pathname !== mount) return undefined;
  const remainder = mount ? pathname.replace(mount, '') : pathname;
  return `/${remainder.replace(/^\/|\/$/g, '')}`;
}

function traverseContract(
  contract: ContractPolicyContract,
  routerPath: readonly string[],
  visit: (procedure: ContractProcedure, path: readonly string[]) => void,
): void {
  if (contract instanceof Lazy) {
    throw new Error(
      `[netscript.service.contract-policy] unresolved lazy oRPC route in contract: ${
        routerPath.length ? routerPath.join('.') : '<root>'
      }`,
    );
  }
  if (isContractProcedure(contract)) {
    visit(contract, routerPath);
    return;
  }

  for (const [segment, child] of Object.entries(contract)) {
    traverseContract(child, [...routerPath, segment], visit);
  }
}

function isContractProcedure(contract: ContractPolicyContract): contract is ContractProcedure {
  return Object.hasOwn(contract, '~orpc');
}

function normalizePolicy(
  procedure: ContractProcedure,
  routerPath: readonly string[],
): ProcedureAccessPolicy | undefined {
  const access = procedure['~orpc'].meta.access;
  if (!access) return undefined;

  const procedureName = routerPath.length ? routerPath.join('.') : '<root>';
  const authentication = readProperty(access, 'authentication');
  if (authentication === 'optional') {
    throw new Error(`${OPTIONAL_AUTHENTICATION_ERROR}: ${procedureName}`);
  }

  const audience = readProperty(access, 'audience');
  if (audience !== undefined && audience !== 'internal') {
    throw new Error(`${UNKNOWN_AUDIENCE_ERROR}: ${procedureName}`);
  }
  if (audience === 'internal' && authentication === 'none') {
    throw new Error(`${PUBLIC_INTERNAL_ERROR}: ${procedureName}`);
  }

  const authorization = readProperty(access, 'authorization');
  return Object.freeze({
    authentication: authentication === 'none' ? 'none' : 'required',
    requiredScopes: readStringList(readProperty(authorization, 'scopes')),
    requiredRoles: readStringList(readProperty(authorization, 'roles')),
    ...(audience === 'internal' ? { audience } : {}),
  });
}

function remapDeprecatedRpcPath(
  path: string,
  binding: ContractPolicyBindingOptions,
): string {
  for (const alias of binding.deprecatedRpcRoutes ?? []) {
    const pathPrefix = normalizePath(alias.pathPrefix);
    const replacementPrefix = normalizePath(alias.replacementPrefix);
    // The canonical destination may be nested beneath the deprecated prefix.
    // Match the RPC transport's distinction between canonical and legacy paths.
    if (isWithinPrefix(path, replacementPrefix)) continue;
    if (path === pathPrefix || path.startsWith(`${pathPrefix}/`)) {
      return `${replacementPrefix}${path.slice(pathPrefix.length)}`;
    }
  }
  return path;
}

function readProperty(value: unknown, property: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, property) : undefined;
}

function readStringProperty(value: unknown, property: string): string | undefined {
  const result = readProperty(value, property);
  return typeof result === 'string' ? result : undefined;
}

function readHttpPath(route: unknown, key: 'path' | 'prefix'): `/${string}` | undefined {
  const path = readStringProperty(route, key);
  if (path === undefined) return undefined;
  return path.startsWith('/') ? `/${path.slice(1)}` : `/${path}`;
}

function readStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(value.filter((item): item is string => typeof item === 'string'));
}
