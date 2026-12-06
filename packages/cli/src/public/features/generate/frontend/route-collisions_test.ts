import { assertEquals, assertThrows } from '@std/assert';
import { FrontendEmissionError } from './contracts.ts';
import {
  assertNoBasePathCollisions,
  assertNoRouteCollisions,
  assertNotPluginLayoutModule,
  assertRouteFilenameParamParity,
  composeUrlPaths,
  extractRouteParamNames,
  normalizeHostBasePath,
  normalizePluginMountBase,
  normalizeRelativeRoutePattern,
  routePatternsOverlap,
} from './route-collisions.ts';

Deno.test('route-collisions: segment overlap detects colon/bracket equivalence, dynamic-vs-static, optional, and catchall', () => {
  assertEquals(routePatternsOverlap('/jobs/:id', '/jobs/:jobId'), true);
  assertEquals(routePatternsOverlap('/jobs/:id', '/jobs/[jobId]'), true);
  assertEquals(routePatternsOverlap('/jobs/:id', '/jobs/settings'), true);
  assertEquals(routePatternsOverlap('/jobs/*', '/jobs/a/b'), true);
  assertEquals(routePatternsOverlap('/jobs/[...slug]', '/jobs/a/b'), true);
  assertEquals(routePatternsOverlap('/jobs/[[id]]', '/jobs'), true);
  assertEquals(routePatternsOverlap('/jobs/:id?', '/jobs'), true);
  assertEquals(routePatternsOverlap('/jobs/list', '/jobs/settings'), false);
  assertEquals(routePatternsOverlap('/jobs/:id/edit', '/jobs/:id/logs'), false);
});

Deno.test('route-collisions: extracts normalized parameter names and composes host basePath cleanly', () => {
  assertEquals(normalizeHostBasePath(undefined), '');
  assertEquals(normalizeHostBasePath('/'), '');
  assertEquals(normalizeHostBasePath('/admin/'), '/admin');
  assertEquals(composeUrlPaths('/admin', '/plugins/jobs'), '/admin/plugins/jobs');
  assertEquals(composeUrlPaths('', '/plugins/jobs'), '/plugins/jobs');
  assertEquals(extractRouteParamNames('/plugins/jobs/:id/[runId]/[...tail]'), [
    'id',
    'runId',
    'tail',
  ]);
  assertEquals(normalizeRelativeRoutePattern('/jobs/:id/', 'jobs/detail/v1'), '/jobs/:id');
  assertEquals(normalizePluginMountBase('/ops/', 'ops'), '/ops');
});

Deno.test('route-collisions: rejects exact and nested basePath conflicts and reserved mount bases', () => {
  const reserved = ['/_fresh', '/api', '/api/plugins', '/_ns'];

  // Exact basePath duplicate
  const exact = assertThrows(
    () =>
      assertNoBasePathCollisions(
        [
          {
            installationId: 'alpha',
            mountId: 'alpha',
            pluginBase: '/ops',
            composedBase: '/ops',
          },
          {
            installationId: 'beta',
            mountId: 'beta',
            pluginBase: '/ops',
            composedBase: '/ops',
          },
        ],
        '',
        reserved,
      ),
    FrontendEmissionError,
  );
  assertEquals(exact.code, 'base-path-collision');

  // Nested prefix overlap (/ops vs /ops/workers)
  const nested = assertThrows(
    () =>
      assertNoBasePathCollisions(
        [
          {
            installationId: 'alpha',
            mountId: 'alpha',
            pluginBase: '/ops',
            composedBase: '/admin/ops',
          },
          {
            installationId: 'beta',
            mountId: 'beta',
            pluginBase: '/ops/workers',
            composedBase: '/admin/ops/workers',
          },
        ],
        '/admin',
        reserved,
      ),
    FrontendEmissionError,
  );
  assertEquals(nested.code, 'base-path-collision');

  // Reserved prefix raw and composed under host basePath
  for (const badBase of ['/_fresh/plugin', '/api/custom', '/api/plugins/hijack']) {
    const err = assertThrows(
      () =>
        assertNoBasePathCollisions(
          [
            {
              installationId: 'alpha',
              mountId: 'alpha',
              pluginBase: badBase,
              composedBase: composeUrlPaths('/admin', badBase),
            },
          ],
          '/admin',
          reserved,
        ),
      FrontendEmissionError,
    );
    assertEquals(err.code, 'reserved-path');
  }
});

Deno.test('route-collisions: rejects duplicate, cross-plugin dynamic/static, wildcard, and reserved routes', () => {
  const reserved = ['/_fresh', '/api', '/api/plugins', '/_ns'];

  // Param rename / bracket equivalence collision
  const paramOverlap = assertThrows(
    () =>
      assertNoRouteCollisions(
        [
          {
            installationId: 'a',
            mountId: 'a',
            routeId: 'r1',
            routePattern: '/items/:id',
            relativePattern: '/ops/items/:id',
            fullPath: '/ops/items/:id',
          },
          {
            installationId: 'b',
            mountId: 'b',
            routeId: 'r2',
            routePattern: '/items/[itemId]',
            relativePattern: '/ops/items/[itemId]',
            fullPath: '/ops/items/[itemId]',
          },
        ],
        '',
        reserved,
      ),
    FrontendEmissionError,
  );
  assertEquals(paramOverlap.code, 'route-collision');

  // Cross-plugin dynamic vs static overlap
  const dynamicVsStatic = assertThrows(
    () =>
      assertNoRouteCollisions(
        [
          {
            installationId: 'a',
            mountId: 'a',
            routeId: 'r1',
            routePattern: '/:id',
            relativePattern: '/shared/:id',
            fullPath: '/app/shared/:id',
          },
          {
            installationId: 'b',
            mountId: 'b',
            routeId: 'r2',
            routePattern: '/settings',
            relativePattern: '/shared/settings',
            fullPath: '/app/shared/settings',
          },
        ],
        '/app',
        reserved,
      ),
    FrontendEmissionError,
  );
  assertEquals(dynamicVsStatic.code, 'route-collision');

  // Same plugin static + param is allowed only if distinct; identical static collides
  const samePluginStatic = assertThrows(
    () =>
      assertNoRouteCollisions(
        [
          {
            installationId: 'a',
            mountId: 'a',
            routeId: 'r1',
            routePattern: '/overview',
            relativePattern: '/plugins/a/overview',
            fullPath: '/plugins/a/overview',
          },
          {
            installationId: 'a',
            mountId: 'a',
            routeId: 'r2',
            routePattern: '/overview',
            relativePattern: '/plugins/a/overview',
            fullPath: '/plugins/a/overview',
          },
        ],
        '',
        reserved,
      ),
    FrontendEmissionError,
  );
  assertEquals(samePluginStatic.code, 'route-collision');

  // Reserved path collision both raw and under host basePath
  const reservedErr = assertThrows(
    () =>
      assertNoRouteCollisions(
        [
          {
            installationId: 'a',
            mountId: 'a',
            routeId: 'r1',
            routePattern: '/plugins/x',
            relativePattern: '/api/plugins/x',
            fullPath: '/console/api/plugins/x',
          },
        ],
        '/console',
        reserved,
      ),
    FrontendEmissionError,
  );
  assertEquals(reservedErr.code, 'reserved-path');
});

Deno.test('route-collisions: rejects plugin _layout modules and filename-vs-pattern param mismatch (K-11)', () => {
  const layoutErr = assertThrows(
    () => assertNotPluginLayoutModule('./routes/_layout.tsx', 'jobs/list/v1'),
    FrontendEmissionError,
  );
  assertEquals(layoutErr.code, 'unsupported-layout');

  const mismatchErr = assertThrows(
    () => assertRouteFilenameParamParity('/jobs/:jobId', './routes/[id].ts', 'jobs/detail/v1'),
    FrontendEmissionError,
  );
  assertEquals(mismatchErr.code, 'param-mismatch');

  // Matching bracket param passes
  assertRouteFilenameParamParity('/jobs/:jobId', './routes/[jobId].ts', 'jobs/detail/v1');
});
