/**
 * Full frontend route-pattern, reserved-path, and `basePath` collision rules.
 *
 * Enforces segment-level pattern overlap (not string equality), reserved host path protection
 * before and after host `basePath` composition, mount-base conflicts across plugins, plugin
 * `_layout` rejection, and route/filename parameter parity (K-11).
 *
 * @module
 */

import { basename } from '@std/path';
import type { IdentityCollision } from '@netscript/plugin-frontend-core';
import { FrontendEmissionError } from './contracts.ts';

/** Format one app identity collision into a deterministic human-readable message. */
export function formatAppIdentityCollision(collision: IdentityCollision): string {
  if (collision.kind === 'duplicate-mount-id') {
    return `duplicate mountId "${collision.mountId}" claimed by [${
      collision.installationIds.join(', ')
    }]`;
  }
  if (collision.kind === 'duplicate-contribution-id') {
    return `duplicate contribution id "${collision.id}" in (${collision.installationId}, ${collision.family})`;
  }
  return `conflicting installation "${collision.installationId}"`;
}

/** Attributed base-path, reserved-path, or route collision across one or more mountIds. */
export interface FrontendCollisionFinding {
  readonly code: FrontendEmissionError['code'];
  readonly message: string;
  readonly mountIds: readonly string[];
}

/** One parsed segment of a normalized URL route pattern. */
export type RouteSegment =
  | { readonly kind: 'static'; readonly value: string; readonly raw: string }
  | {
    readonly kind: 'param';
    readonly name: string;
    readonly optional: boolean;
    readonly raw: string;
  }
  | {
    readonly kind: 'catchall';
    readonly name: string;
    readonly optional: boolean;
    readonly raw: string;
  };

/** Mount base claim from one plugin installation. */
export interface PluginMountBaseClaim {
  readonly installationId: string;
  readonly mountId: string;
  readonly pluginBase: string;
  readonly composedBase: string;
}

/** Route pattern claim from one plugin installation. */
export interface PluginRouteClaim {
  readonly installationId: string;
  readonly mountId: string;
  readonly routeId: string;
  readonly routePattern: string;
  readonly relativePattern: string;
  readonly fullPath: string;
}

const INVALID_PATH_CHAR = /[^\x21-\x7e]|[%?#\\'"`]/;

/** Normalize a host `basePath` (`''` or `'/segment/...'` with no trailing slash). */
export function normalizeHostBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath === '' || basePath === '/') return '';
  if (!basePath.startsWith('/') || INVALID_PATH_CHAR.test(basePath)) {
    throw new FrontendEmissionError(
      'base-path-collision',
      `Host basePath ${JSON.stringify(basePath)} must be empty or a clean path starting with "/".`,
    );
  }
  const trimmed = basePath.replace(/\/+$/, '');
  const segments = trimmed.slice(1).split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    throw new FrontendEmissionError(
      'base-path-collision',
      `Host basePath ${JSON.stringify(basePath)} contains invalid or traversal segments.`,
    );
  }
  return trimmed;
}

/** Normalize a plugin mount base (must be a non-root clean absolute path such as `'/workers'`). */
export function normalizePluginMountBase(
  base: string,
  subject: string,
): string {
  if (!base.startsWith('/') || INVALID_PATH_CHAR.test(base)) {
    throw new FrontendEmissionError(
      'base-path-collision',
      `Plugin "${subject}" base ${
        JSON.stringify(base)
      } must start with "/" and contain clean URL segments.`,
    );
  }
  const trimmed = base.replace(/\/+$/, '');
  if (trimmed.length === 0) {
    throw new FrontendEmissionError(
      'base-path-collision',
      `Plugin "${subject}" cannot claim root mount base "/"; remap it under a non-root prefix such as "/plugins/${subject}".`,
    );
  }
  const segments = trimmed.slice(1).split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    throw new FrontendEmissionError(
      'base-path-collision',
      `Plugin "${subject}" base ${JSON.stringify(base)} contains invalid or traversal segments.`,
    );
  }
  return trimmed;
}

/** Normalize a contribution's route pattern relative to its mount base (`'/'` or `'/jobs/:id'`). */
export function normalizeRelativeRoutePattern(pattern: string, subject: string): string {
  if (!pattern.startsWith('/') || INVALID_PATH_CHAR.test(pattern)) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Route "${subject}" routePattern ${
        JSON.stringify(pattern)
      } must start with "/" and contain valid URL pattern segments.`,
    );
  }
  const trimmed = pattern === '/' ? '/' : pattern.replace(/\/+$/, '');
  if (trimmed === '/') return '/';
  const segments = trimmed.slice(1).split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    throw new FrontendEmissionError(
      'invalid-contribution',
      `Route "${subject}" routePattern ${
        JSON.stringify(pattern)
      } contains invalid or traversal segments.`,
    );
  }
  return trimmed;
}

/** Compose two normalized URL paths without introducing double slashes. */
export function composeUrlPaths(prefix: string, suffix: string): string {
  const cleanPrefix = prefix === '/' ? '' : prefix.replace(/\/+$/, '');
  const cleanSuffix = suffix === '/' ? '' : suffix.replace(/\/+$/, '');
  const combined = `${cleanPrefix}${cleanSuffix}`;
  return combined.length === 0 ? '/' : combined;
}

/** Parse a normalized route pattern into typed segments. */
export function parseRouteSegments(pattern: string): readonly RouteSegment[] {
  const trimmed = pattern === '/' ? '' : pattern.replace(/^\/+|\/+$/g, '');
  if (trimmed.length === 0) return [];
  return trimmed.split('/').map((raw): RouteSegment => {
    if (raw === '*') {
      return { kind: 'catchall', name: '*', optional: true, raw };
    }
    const optionalCatchall = /^\[\[\.\.\.([A-Za-z0-9_-]+)\]\]$/.exec(raw);
    if (optionalCatchall) {
      return { kind: 'catchall', name: optionalCatchall[1]!, optional: true, raw };
    }
    const catchall = /^\[\.\.\.([A-Za-z0-9_-]+)\]$/.exec(raw);
    if (catchall) {
      return { kind: 'catchall', name: catchall[1]!, optional: false, raw };
    }
    const optionalBracket = /^\[\[([A-Za-z0-9_-]+)\]\]$/.exec(raw);
    if (optionalBracket) {
      return { kind: 'param', name: optionalBracket[1]!, optional: true, raw };
    }
    const bracket = /^\[([A-Za-z0-9_-]+)\]$/.exec(raw);
    if (bracket) {
      return { kind: 'param', name: bracket[1]!, optional: false, raw };
    }
    const colon = /^:([A-Za-z0-9_-]+)(\?)?$/.exec(raw);
    if (colon) {
      return { kind: 'param', name: colon[1]!, optional: colon[2] === '?', raw };
    }
    return { kind: 'static', value: raw, raw };
  });
}

/** Extract ordered parameter names declared by a route pattern. */
export function extractRouteParamNames(pattern: string): readonly string[] {
  const names: string[] = [];
  for (const segment of parseRouteSegments(pattern)) {
    if (segment.kind === 'param' || (segment.kind === 'catchall' && segment.name !== '*')) {
      names.push(segment.name);
    }
  }
  return names;
}

/**
 * Determine whether two route patterns can match at least one common concrete URL path.
 *
 * Uses memoized dynamic programming over segment kinds (`static`, `param`, `optional`, `catchall`).
 */
export function routePatternsOverlap(leftPattern: string, rightPattern: string): boolean {
  const left = parseRouteSegments(leftPattern);
  const right = parseRouteSegments(rightPattern);
  return segmentsOverlap(left, right);
}

/**
 * Canonical structural signature for intra-plugin duplicate detection: two routes in the same
 * plugin collide when their segment kinds and static values match (e.g. `:id` vs `:jobId` or
 * `:id` vs `[id]`), while static `/jobs/new` and dynamic `/jobs/:id` remain distinct.
 */
export function routeStructuralSignature(pattern: string): string {
  const segments = parseRouteSegments(pattern);
  if (segments.length === 0) return '/';
  return '/' + segments.map((segment) => {
    if (segment.kind === 'static') return segment.value;
    if (segment.kind === 'param') return segment.optional ? ':param?' : ':param';
    return segment.optional ? '*?' : '*';
  }).join('/');
}

/** Reject plugin `_layout` modules, which are explicitly unsupported in v1. */
export function assertNotPluginLayoutModule(moduleRef: string, subject: string): void {
  const leaf = basename(moduleRef).replace(/\.(?:[cm]?tsx?|[cm]?jsx?)$/, '');
  if (leaf === '_layout') {
    throw new FrontendEmissionError(
      'unsupported-layout',
      `Route "${subject}" references unsupported plugin _layout module "${moduleRef}"; plugin _layout modules are rejected in v1.`,
    );
  }
}

/**
 * Enforce K-11 param parity when a route module filename declares Fresh bracket parameters
 * (for example `[id].tsx` vs `routePattern: '/jobs/:jobId'`).
 */
export function assertRouteFilenameParamParity(
  routePattern: string,
  moduleRef: string,
  subject: string,
): void {
  const stem = basename(moduleRef).replace(/\.(?:[cm]?tsx?|[cm]?jsx?)$/, '');
  const filenameParams = [...stem.matchAll(/\[(?:\[\.\.\.|\.\.\.|\[)?([A-Za-z0-9_-]+)\]?\]/g)]
    .map((match) => match[1]!);
  if (filenameParams.length === 0) return;
  const routeParams = new Set(extractRouteParamNames(routePattern));
  const missing = filenameParams.filter((param) => !routeParams.has(param));
  if (missing.length > 0) {
    throw new FrontendEmissionError(
      'param-mismatch',
      `Route "${subject}" routePattern "${routePattern}" disagrees with module filename "${moduleRef}": filename parameter(s) [${
        missing.join(', ')
      }] are not declared in routePattern.`,
    );
  }
}

/** Collect all mount-base collisions against host `basePath`, reserved paths, and peer mounts. */
export function findBasePathCollisions(
  claims: readonly PluginMountBaseClaim[],
  hostBasePath: string,
  reservedPaths: readonly string[],
): readonly FrontendCollisionFinding[] {
  const findings: FrontendCollisionFinding[] = [];
  const normalizedReserved = expandReservedPaths(reservedPaths, hostBasePath);
  for (const claim of claims) {
    if (hostBasePath.length > 0 && claim.pluginBase === hostBasePath) {
      findings.push({
        code: 'base-path-collision',
        mountIds: [claim.mountId],
        message:
          `Plugin "${claim.mountId}" mount base "${claim.pluginBase}" conflicts with host basePath "${hostBasePath}"; configure a distinct mount base or host basePathOverrides.`,
      });
    }
    for (const reserved of normalizedReserved) {
      if (
        pathMatchesReservedPrefix(claim.pluginBase, reserved) ||
        pathMatchesReservedPrefix(claim.composedBase, reserved)
      ) {
        findings.push({
          code: 'reserved-path',
          mountIds: [claim.mountId],
          message:
            `Plugin "${claim.mountId}" mount base "${claim.pluginBase}" (composed "${claim.composedBase}") collides with reserved host path "${reserved}"; remap it via host basePathOverrides.`,
        });
      }
    }
  }

  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const left = claims[i]!;
      const right = claims[j]!;
      if (
        left.composedBase === right.composedBase ||
        isSegmentPrefix(left.composedBase, right.composedBase) ||
        isSegmentPrefix(right.composedBase, left.composedBase)
      ) {
        findings.push({
          code: 'base-path-collision',
          mountIds: [left.mountId, right.mountId],
          message:
            `Mount base conflict between "${left.mountId}" ("${left.composedBase}") and "${right.mountId}" ("${right.composedBase}"); remap one installation via host basePathOverrides.`,
        });
      }
    }
  }
  return findings;
}

/** Validate all plugin mount bases against reserved host paths, host `basePath`, and each other. */
export function assertNoBasePathCollisions(
  claims: readonly PluginMountBaseClaim[],
  hostBasePath: string,
  reservedPaths: readonly string[],
): void {
  const first = findBasePathCollisions(claims, hostBasePath, reservedPaths)[0];
  if (first) throw new FrontendEmissionError(first.code, first.message);
}

/** Collect all route collisions against reserved host paths and peer route patterns. */
export function findRouteCollisions(
  claims: readonly PluginRouteClaim[],
  hostBasePath: string,
  reservedPaths: readonly string[],
): readonly FrontendCollisionFinding[] {
  const findings: FrontendCollisionFinding[] = [];
  const normalizedReserved = expandReservedPaths(reservedPaths, hostBasePath);
  for (const claim of claims) {
    for (const reserved of normalizedReserved) {
      if (
        pathMatchesReservedPrefix(claim.relativePattern, reserved) ||
        pathMatchesReservedPrefix(claim.fullPath, reserved)
      ) {
        findings.push({
          code: 'reserved-path',
          mountIds: [claim.mountId],
          message:
            `Route "${claim.mountId}/${claim.routeId}" ("${claim.fullPath}") collides with reserved host path "${reserved}"; remap plugin "${claim.mountId}" basePath.`,
        });
      }
    }
  }

  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const left = claims[i]!;
      const right = claims[j]!;
      if (left.mountId === right.mountId) {
        if (routeStructuralSignature(left.fullPath) === routeStructuralSignature(right.fullPath)) {
          findings.push({
            code: 'route-collision',
            mountIds: [left.mountId],
            message:
              `Duplicate route pattern within plugin "${left.mountId}": "${left.routeId}" ("${left.fullPath}") collides with "${right.routeId}" ("${right.fullPath}").`,
          });
        }
        continue;
      }
      if (
        routePatternsOverlap(left.fullPath, right.fullPath) ||
        routePatternsOverlap(left.relativePattern, right.relativePattern)
      ) {
        findings.push({
          code: 'route-collision',
          mountIds: [left.mountId, right.mountId],
          message:
            `Route pattern collision between "${left.mountId}/${left.routeId}" ("${left.fullPath}") and "${right.mountId}/${right.routeId}" ("${right.fullPath}"); remap one plugin via host basePathOverrides.`,
        });
      }
    }
  }
  return findings;
}

/** Validate all resolved routes against reserved host paths and route-pattern collisions. */
export function assertNoRouteCollisions(
  claims: readonly PluginRouteClaim[],
  hostBasePath: string,
  reservedPaths: readonly string[],
): void {
  const first = findRouteCollisions(claims, hostBasePath, reservedPaths)[0];
  if (first) throw new FrontendEmissionError(first.code, first.message);
}

function expandReservedPaths(
  reservedPaths: readonly string[],
  hostBasePath: string,
): readonly string[] {
  const expanded = new Set<string>();
  for (const raw of reservedPaths) {
    const clean = raw === '/' ? '/' : raw.replace(/\/+$/, '');
    if (!clean.startsWith('/')) continue;
    expanded.add(clean);
    if (hostBasePath.length > 0 && clean !== '/') {
      expanded.add(composeUrlPaths(hostBasePath, clean));
    }
  }
  return [...expanded].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function pathMatchesReservedPrefix(candidatePattern: string, reservedPath: string): boolean {
  if (reservedPath === '/') return candidatePattern === '/';
  const reservedPrefix = [
    ...parseRouteSegments(reservedPath),
    { kind: 'catchall' as const, name: '*', optional: true, raw: '*' },
  ];
  return segmentsOverlap(parseRouteSegments(candidatePattern), reservedPrefix);
}

function isSegmentPrefix(prefix: string, candidate: string): boolean {
  const prefixSegments = prefix.replace(/^\/+|\/+$/g, '').split('/');
  const candidateSegments = candidate.replace(/^\/+|\/+$/g, '').split('/');
  if (prefixSegments.length > candidateSegments.length) return false;
  return prefixSegments.every((segment, index) => candidateSegments[index] === segment);
}

function segmentsOverlap(
  left: readonly RouteSegment[],
  right: readonly RouteSegment[],
): boolean {
  const memo = new Map<string, boolean>();
  const visit = (i: number, j: number, leftConsumed: boolean, rightConsumed: boolean): boolean => {
    const key = `${i}:${j}:${leftConsumed ? 1 : 0}:${rightConsumed ? 1 : 0}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let result = false;
    if (i === left.length && j === right.length) {
      result = true;
    } else if (i < left.length && isSkippable(left[i]!, leftConsumed)) {
      result = visit(i + 1, j, false, rightConsumed);
    } else if (j < right.length && isSkippable(right[j]!, rightConsumed)) {
      result = visit(i, j + 1, leftConsumed, false);
    }

    if (!result && i < left.length && j < right.length) {
      const a = left[i]!;
      const b = right[j]!;
      if (a.kind === 'catchall' && b.kind === 'catchall') {
        // Consume one shared concrete segment under both catchalls, or finish either.
        result = visit(i, j, true, true) ||
          visit(i + 1, j, false, true) ||
          visit(i, j + 1, true, false) ||
          visit(i + 1, j + 1, false, false);
      } else if (a.kind === 'catchall') {
        // Catchall consumes b and either continues or ends.
        result = visit(i, j + 1, true, false) || visit(i + 1, j + 1, false, false);
      } else if (b.kind === 'catchall') {
        result = visit(i + 1, j, false, true) || visit(i + 1, j + 1, false, false);
      } else if (singleSegmentsMatch(a, b)) {
        result = visit(i + 1, j + 1, false, false);
      }
    }

    memo.set(key, result);
    return result;
  };
  return visit(0, 0, false, false);
}

function isSkippable(segment: RouteSegment, alreadyConsumed: boolean): boolean {
  if (segment.kind === 'static') return false;
  if (segment.kind === 'param') return segment.optional;
  return segment.optional || alreadyConsumed;
}

function singleSegmentsMatch(
  left: Extract<RouteSegment, { kind: 'static' | 'param' }>,
  right: Extract<RouteSegment, { kind: 'static' | 'param' }>,
): boolean {
  if (left.kind === 'static' && right.kind === 'static') {
    return left.value === right.value;
  }
  return true;
}
