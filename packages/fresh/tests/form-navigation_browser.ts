import { assert, assertEquals } from '@std/assert';
import { fromFileUrl } from '@std/path';
import {
  reservePort,
  runPlaywright,
  startLockedVite,
  stopVite,
  waitForServer,
} from './_fixtures/browser-runtime.ts';

const PLAYWRIGHT_SESSION = 'netscript-fresh-form-navigation';
const ROUTE_BINDING_SESSION = 'netscript-fresh-route-binding';
const PARTIAL_NAVIGATION_SESSION = 'netscript-fresh-partial-navigation';
const SHOWCASE_ISLAND_SESSION = 'netscript-fresh-showcase-island';
const FIXTURE_ROOT = fromFileUrl(
  new URL('./fixtures/form-navigation-browser/', import.meta.url),
);
const ROUTE_BINDING_FIXTURE_ROOT = fromFileUrl(
  new URL('./fixtures/route-binding-browser/', import.meta.url),
);
const PARTIAL_NAVIGATION_FIXTURE_ROOT = fromFileUrl(
  new URL('./fixtures/partial-navigation-browser/', import.meta.url),
);
interface BarrierState {
  readonly arrived: number;
  readonly released: boolean;
  readonly completed: number;
  readonly cancelled: number;
}
Deno.test({
  name: 'browser: document form redirect beats inherited body client nav without runtime errors',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const url = `http://127.0.0.1:${port}/`;
    const playwrightOutput = await Deno.makeTempDir({ prefix: 'netscript-form-browser-' });
    const vite = startLockedVite(FIXTURE_ROOT, port);

    try {
      await waitForServer(url, vite);
      await runPlaywright(['-s', PLAYWRIGHT_SESSION, 'open', 'about:blank'], playwrightOutput);
      const result = await runPlaywright([
        '--raw',
        '-s',
        PLAYWRIGHT_SESSION,
        'run-code',
        `async page => {
          const runtimeErrors = [];
          page.on('pageerror', error => runtimeErrors.push(String(error)));
          page.on('console', message => {
            if (message.type() === 'error') runtimeErrors.push(message.text());
          });
          await page.goto(${JSON.stringify(url)});
          await page.waitForFunction(() =>
            document.readyState === 'complete' &&
            performance.getEntriesByType('resource').some(entry =>
              entry.name.includes('/entrypoints/internal-client.ts')
            )
          );
          const documentForm = page.locator('#document-form');
          const clientForm = page.locator('#client-form');
          const documentAttr = await documentForm.getAttribute('f-client-nav');
          const clientAttr = await clientForm.getAttribute('f-client-nav');
          await page.evaluate(() => globalThis.__formNavigationSentinel = 'preserved');
          await page.getByRole('button', { name: 'Validate client' }).click();
          await page.getByRole('alert').waitFor();
          const sentinel = await page.evaluate(() => globalThis.__formNavigationSentinel);
          await page.getByRole('button', { name: 'Create redirect' }).click();
          await page.waitForURL('**/success');
          await page.getByRole('heading', { name: 'Redirect completed' }).waitFor();
          return {
            documentAttr,
            clientAttr,
            sentinel,
            runtimeErrors,
            finalUrl: page.url(),
          };
        }`,
      ], playwrightOutput);
      const evidence = JSON.parse(result.trim()) as {
        readonly documentAttr: string | null;
        readonly clientAttr: string | null;
        readonly sentinel: string | null;
        readonly runtimeErrors: readonly string[];
        readonly finalUrl: string;
      };
      assertEquals(evidence.documentAttr, 'false');
      assertEquals(evidence.clientAttr, null);
      assertEquals(evidence.sentinel, 'preserved');
      assertEquals(evidence.runtimeErrors, []);
      assertEquals(evidence.finalUrl, `http://127.0.0.1:${port}/success`);
    } finally {
      await runPlaywright(['-s', PLAYWRIGHT_SESSION, 'close'], playwrightOutput, false);
      await stopVite(vite);
      await Deno.remove(playwrightOutput, { recursive: true });
    }
  },
});
Deno.test({
  name: 'browser: ordered partial navigation drains stale A/B bodies and keeps final A',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const url = `http://127.0.0.1:${port}/a`;
    const playwrightOutput = await Deno.makeTempDir({ prefix: 'netscript-partial-browser-' });
    const vite = startLockedVite(PARTIAL_NAVIGATION_FIXTURE_ROOT, port, 'piped');
    const viteStatus = vite.status;
    const viteStdoutPromise = new Response(vite.stdout).text();
    const viteStderrPromise = new Response(vite.stderr).text();
    let result = '';
    let executionError: unknown;
    try {
      await waitForServer(new URL('/control/health', url).href, vite);
      await runPlaywright(
        ['-s', PARTIAL_NAVIGATION_SESSION, 'open', 'about:blank'],
        playwrightOutput,
      );
      result = await runPlaywright([
        '--raw',
        '-s',
        PARTIAL_NAVIGATION_SESSION,
        'run-code',
        `async page => {
          const pageErrors = [];
          const consoleErrors = [];
          const consoleWarnings = [];
          const requestFailures = [];
          const partialResponses = [];
          const markerResponseBodies = [];
          const staleNetwork = [];
          let traceStaleNetwork = false;
          let documentRequests = 0;
          page.on('pageerror', error => pageErrors.push(String(error)));
          page.on('console', message => {
            if (message.type() === 'error') consoleErrors.push(message.text());
            if (message.type() === 'warning') consoleWarnings.push(message.text());
          });
          page.on('request', request => {
            if (traceStaleNetwork) staleNetwork.push({ kind: 'request', url: request.url(), partial: request.headers()['fresh-partial'] });
            if (request.resourceType() === 'document') documentRequests++;
          });
          page.on('requestfailed', request => requestFailures.push({
            url: request.url(),
            error: request.failure()?.errorText ?? 'unknown',
          }));
          page.on('response', response => {
            if (traceStaleNetwork) staleNetwork.push({ kind: 'response', url: response.url(), partial: response.request().headers()['fresh-partial'] });
            const responseUrl = response.url();
            if (response.request().resourceType() === 'document' || responseUrl.includes('phase=mount')) markerResponseBodies.push(response.text());
            if (response.request().headers()['fresh-partial'] === 'true') {
              partialResponses.push({ url: response.url(), status: response.status() });
            }
          });
          const barrierArrived = name => page.waitForFunction(async barrier => {
            const state = await (await fetch('/control/state')).json();
            return state[barrier].arrived === 1;
          }, name);
          const markRegionMount = name => page.evaluate(marker => {
            const region = document.querySelector('#region-content');
            const remounted = region.__keyedPartialProbe === undefined;
            region.__keyedPartialProbe = marker;
            return remounted;
          }, name);
          await page.goto(${JSON.stringify(url)});
          await page.waitForFunction(() => globalThis.__partialNavigation != null);
          await page.evaluate(() => globalThis.__sameDocumentSentinel = 'preserved');
          const colonHtml = await page.evaluate(async () => await (await fetch('/colon-marker')).text());
          const colonMarker = colonHtml.match(/<!--(fresh-partial:replace:colon:probe)-->/)?.[1] ?? null;
          await markRegionMount('region-a');
          await page.getByRole('link', { name: 'Navigate to B' }).click();
          await page.getByRole('heading', { name: 'Page B mount' }).waitFor();
          const remountB = await markRegionMount('region-b');
          await page.getByRole('button', { name: 'Update current region' }).click();
          await page.waitForFunction(() => document.querySelector('#region-content')?.textContent === 'b-mount-updated');
          const bRegion = await page.locator('#region-content').textContent();
          await markRegionMount('region-b-updated');
          await page.getByRole('link', { name: 'Navigate to A' }).click();
          await page.getByRole('heading', { name: 'Page A mount' }).waitFor();
          const remountA2 = await markRegionMount('region-a');
          const dynamicMarkers = (await Promise.all(markerResponseBodies)).map(html =>
            html.match(/<!--(fresh-partial:replace:region-[ab])-->/)?.[1] ?? null
          );
          await page.getByRole('button', { name: 'Update current region' }).click();
          await page.waitForFunction(() => document.querySelector('#region-content')?.textContent === 'a-mount-updated');
          const aRegion = await page.locator('#region-content').textContent();
          traceStaleNetwork = true;
          const oldRegionResponsePromise = page.waitForResponse(response =>
            response.url().includes('hold=old-region')
          );
          await page.getByRole('button', { name: 'Start stale A region' }).click();
          await barrierArrived('old-region');
          const staleBResponsePromise = page.waitForResponse(response =>
            response.url().includes('hold=stale-b')
          );
          await page.getByRole('link', { name: 'Start stale B' }).click();
          await barrierArrived('stale-b');
          await page.evaluate(() => globalThis.__partialNavigation.navigate('/a?phase=final'));
          await page.getByRole('heading', { name: 'Page A final' }).waitFor();
          await page.getByRole('button', { name: 'Update current region' }).click();
          await page.waitForFunction(() => document.querySelector('#region-content')?.textContent === 'a-final-updated');
          const eventsAtFinal = await page.evaluate(() => [...globalThis.__partialNavigationEvents]);
          await page.evaluate(() => {
            globalThis.__postFinalHeadings = [];
            globalThis.__postFinalHeadingObserver = new MutationObserver(() => {
              const heading = document.querySelector('h1')?.textContent;
              if (heading != null) globalThis.__postFinalHeadings.push(heading);
            });
            globalThis.__postFinalHeadingObserver.observe(document.documentElement, {
              childList: true, subtree: true, characterData: true,
            });
          });
          await page.evaluate(async () => {
            await Promise.all([
              fetch('/control/release/old-region', { method: 'POST' }),
              fetch('/control/release/stale-b', { method: 'POST' }),
            ]);
          });
          const staleResponses = await Promise.all([oldRegionResponsePromise, staleBResponsePromise]);
          const [oldRegionResponse, staleBResponse] = staleResponses;
          await Promise.all([oldRegionResponse.finished(), staleBResponse.finished()]);
          await page.waitForFunction(async () => {
            const state = await (await fetch('/control/state')).json();
            return state['old-region'].completed === 1 && state['stale-b'].completed === 1;
          });
          await page.evaluate(() => new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          ));
          traceStaleNetwork = false;
          const postFinalHeadings = await page.evaluate(() => {
            globalThis.__postFinalHeadingObserver.disconnect();
            return [...globalThis.__postFinalHeadings];
          });
          return {
            finalUrl: page.url(),
            title: await page.title(),
            heading: await page.locator('h1').textContent(),
            regionContent: await page.locator('#region-content').textContent(),
            dynamicMarkers,
            dynamicRemounts: [remountB, remountA2],
            colonMarker,
            bRegion,
            aRegion,
            routeEvents: await page.evaluate(() => [...globalThis.__partialNavigationEvents]),
            eventsAtFinal,
            postFinalHeadings,
            sentinel: await page.evaluate(() => globalThis.__sameDocumentSentinel),
            documentRequests,
            partialResponses,
            staleNetwork,
            staleStatuses: [oldRegionResponse.status(), staleBResponse.status()],
            barrierState: await page.evaluate(async () => await (await fetch('/control/state')).json()),
            requestFailures,
            pageErrors,
            consoleErrors,
            consoleWarnings,
            overlayCount: await page.locator('vite-error-overlay').count(),
          };
        }`,
      ], playwrightOutput);
    } catch (error) {
      executionError = error;
    } finally {
      try {
        await releaseAndDrainPartialBarriers(playwrightOutput);
      } catch (error) {
        executionError ??= error;
      }
      await runPlaywright(['-s', PARTIAL_NAVIGATION_SESSION, 'close'], playwrightOutput, false);
      try {
        vite.kill('SIGTERM');
      } catch {
        // The fixture process already stopped; cleanup can continue.
      }
    }
    const status = await viteStatus;
    const viteStdout = await viteStdoutPromise;
    const viteStderr = await viteStderrPromise;
    await Deno.remove(playwrightOutput, { recursive: true });
    if (executionError !== undefined) {
      throw new Error(
        `Partial-navigation fixture failed; Vite status ${status.code}\n${viteStdout}\n${viteStderr}`,
        { cause: executionError },
      );
    }
    const evidence = JSON.parse(result.trim()) as {
      readonly [key: string]: unknown;
      readonly routeEvents: readonly string[];
      readonly postFinalHeadings: readonly string[];
      readonly partialResponses: readonly { readonly url: string; readonly status: number }[];
      readonly staleNetwork: readonly {
        readonly kind: string;
        readonly url: string;
        readonly partial?: string;
      }[];
      readonly barrierState: Readonly<Record<string, BarrierState>>;
    };
    console.log(JSON.stringify({ ...evidence, viteStdout, viteStderr }));
    assertEquals(evidence.finalUrl, `http://127.0.0.1:${port}/a?phase=final`);
    assertEquals(evidence.title, 'A final');
    assertEquals(evidence.heading, 'Page A final');
    assertEquals(evidence.regionContent, 'a-final-updated');
    assertEquals(evidence.dynamicMarkers, [
      'fresh-partial:replace:region-a',
      'fresh-partial:replace:region-b',
      'fresh-partial:replace:region-a',
    ]);
    assertEquals(evidence.dynamicRemounts, [true, true]);
    assertEquals(evidence.colonMarker, 'fresh-partial:replace:colon:probe');
    assertEquals(evidence.bRegion, 'b-mount-updated');
    assertEquals(evidence.aRegion, 'a-mount-updated');
    assertEquals(evidence.routeEvents, evidence.eventsAtFinal);
    assertEquals(evidence.postFinalHeadings.some((heading) => heading.includes('Page B')), false);
    assertEquals(evidence.sentinel, 'preserved');
    assertEquals(evidence.documentRequests, 1);
    assert(evidence.partialResponses.length >= 7);
    assertEquals(evidence.partialResponses.every(({ status }) => status === 200), true);
    const heldNetwork = evidence.staleNetwork.filter(({ url }) => url.includes('hold='));
    assertEquals(heldNetwork.filter(({ kind }) => kind === 'request').length, 2);
    assertEquals(heldNetwork.filter(({ kind }) => kind === 'response').length, 2);
    assertEquals(
      heldNetwork.every(({ partial }) => partial === 'true'),
      true,
    );
    assertEquals(evidence.staleStatuses, [200, 200]);
    assertEquals(evidence.barrierState['old-region'], {
      arrived: 1,
      released: true,
      completed: 1,
      cancelled: 0,
    });
    assertEquals(evidence.barrierState['stale-b'], {
      arrived: 1,
      released: true,
      completed: 1,
      cancelled: 0,
    });
    assertEquals(evidence.requestFailures, []);
    assertEquals(evidence.pageErrors, []);
    assertEquals(evidence.consoleErrors, []);
    assertEquals(evidence.consoleWarnings, []);
    assertEquals(evidence.routeEvents.at(-1), 'push:/a?phase=final');
    assertEquals(evidence.routeEvents, [
      'push:/b?phase=mount',
      'push:/a?phase=mount',
      'push:/b?phase=race&hold=stale-b',
      'push:/a?phase=final',
    ]);
    assertEquals(evidence.overlayCount, 0);
    assertEquals(/AbortSignal|signal has been aborted|vite-error-overlay/i.test(viteStdout), false);
    assertEquals(/AbortSignal|signal has been aborted|vite-error-overlay/i.test(viteStderr), false);
  },
});
Deno.test({
  name: 'browser: generated Form-C dynamic route resolves path during fresh partial navigation',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const url = `http://127.0.0.1:${port}/`;
    const playwrightOutput = await Deno.makeTempDir({ prefix: 'netscript-route-browser-' });
    const vite = startLockedVite(ROUTE_BINDING_FIXTURE_ROOT, port);

    try {
      await waitForServer(url, vite);
      await runPlaywright(['-s', ROUTE_BINDING_SESSION, 'open', 'about:blank'], playwrightOutput);
      const result = await runPlaywright([
        '--raw',
        '-s',
        ROUTE_BINDING_SESSION,
        'run-code',
        `async page => {
          const runtimeErrors = [];
          page.on('pageerror', error => runtimeErrors.push(String(error)));
          page.on('console', message => {
            if (message.type() === 'error') runtimeErrors.push(message.text());
          });
          await page.goto(${JSON.stringify(url)});
          await page.waitForFunction(() =>
            document.readyState === 'complete' &&
            performance.getEntriesByType('resource').some(entry =>
              entry.name.includes('/entrypoints/internal-client.ts')
            )
          );
          const partialResponsePromise = page.waitForResponse(response => {
            const responseUrl = response.url();
            return responseUrl.endsWith('/orders/order-42') &&
              response.request().headers()['fresh-partial'] === 'true';
          });
          await page.getByRole('link', { name: 'Load order 42' }).click();
          const partialResponse = await partialResponsePromise;
          const partialStatus = partialResponse.status();
          let orderId = null;
          let selfHref = null;
          if (partialStatus === 200) {
            await page.locator('#order-id').waitFor();
            orderId = await page.locator('#order-id').textContent();
            selfHref = await page.locator('#order-self-link').getAttribute('href');
          }
          return {
            partialStatus,
            partialUrl: partialResponse.url(),
            partialHeader: partialResponse.request().headers()['fresh-partial'],
            orderId,
            selfHref,
            runtimeErrors,
            finalUrl: page.url(),
          };
        }`,
      ], playwrightOutput);
      const evidence = JSON.parse(result.trim()) as {
        readonly partialStatus: number;
        readonly partialUrl: string;
        readonly partialHeader: string;
        readonly orderId: string | null;
        readonly selfHref: string | null;
        readonly runtimeErrors: readonly string[];
        readonly finalUrl: string;
      };
      assertEquals(evidence.partialStatus, 200);
      assertEquals(
        evidence.partialHeader,
        'true',
      );
      assertEquals(new URL(evidence.partialUrl).pathname, '/orders/order-42');
      assertEquals(evidence.orderId, 'order-42');
      assertEquals(evidence.selfHref, '/orders/order-42');
      assertEquals(evidence.runtimeErrors, []);
      assertEquals(evidence.finalUrl, `http://127.0.0.1:${port}/orders/order-42`);
    } finally {
      await runPlaywright(['-s', ROUTE_BINDING_SESSION, 'close'], playwrightOutput, false);
      await stopVite(vite);
      await Deno.remove(playwrightOutput, { recursive: true });
    }
  },
});
async function releaseAndDrainPartialBarriers(cwd: string): Promise<void> {
  await runPlaywright([
    '--raw',
    '-s',
    PARTIAL_NAVIGATION_SESSION,
    'run-code',
    `async page => {
      await page.evaluate(async () => await Promise.all([
        fetch('/control/release/old-region', { method: 'POST' }),
        fetch('/control/release/stale-b', { method: 'POST' }),
      ]));
      await page.waitForFunction(async () => {
        const state = await (await fetch('/control/state')).json();
        return ['old-region', 'stale-b'].every(name =>
          state[name].released && state[name].completed === state[name].arrived &&
          state[name].cancelled === 0
        );
      });
    }`,
  ], cwd);
}
Deno.test({
  name: 'browser: definePage hook layout preserves a route-local query island through hydration',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const url = `http://127.0.0.1:${port}/examples/service`;
    const playwrightOutput = await Deno.makeTempDir({ prefix: 'netscript-island-browser-' });
    const vite = startLockedVite(ROUTE_BINDING_FIXTURE_ROOT, port);

    try {
      await waitForServer(url, vite);
      const servedHtml = await (await fetch(url)).text();
      const directServedHtml = await (
        await fetch(`http://127.0.0.1:${port}/examples/service-direct`)
      ).text();
      const servedEvidence = {
        directFreshIslandMarker:
          directServedHtml.includes('/routes/examples/(_islands)/ServiceShowcaseLab.tsx') &&
          directServedHtml.includes(
            '<!--fresh-island:0-->',
          ),
        directInitialRowReached: directServedHtml.includes(
          'id="service-showcase-row">Server row</p>',
        ),
        freshIslandMarker: servedHtml.includes('<!--fresh-island:0-->'),
        clientBootImport: servedHtml.includes('/routes/examples/(_islands)/ServiceShowcaseLab.tsx'),
        layerReached: servedHtml.includes('id="service-showcase-layer"'),
        layoutReached: servedHtml.includes('id="service-showcase-layout"'),
        initialRowReached: servedHtml.includes('id="service-showcase-row">Server row</p>'),
      };

      await runPlaywright(
        ['-s', SHOWCASE_ISLAND_SESSION, 'open', 'about:blank'],
        playwrightOutput,
      );
      const result = await runPlaywright([
        '--raw',
        '-s',
        SHOWCASE_ISLAND_SESSION,
        'run-code',
        `async page => {
          const runtimeErrors = [];
          const consoleErrors = [];
          const networkRequestFailures = [];
          const clientRequests = [];
          const clientResponses = [];
          const clientRequestFailures = [];
          const nonSuccessfulResponses = [];
          const isObservedClientAsset = url =>
            url.includes('/entrypoints/internal-client.ts') || url.includes('ServiceShowcaseLab');
          page.on('pageerror', error => runtimeErrors.push(String(error)));
          page.on('console', message => {
            if (message.type() === 'error') {
              const location = message.location();
              runtimeErrors.push(message.text());
              consoleErrors.push({
                text: message.text(),
                url: location.url,
                lineNumber: location.lineNumber,
                columnNumber: location.columnNumber,
              });
            }
          });
          page.on('request', request => {
            if (isObservedClientAsset(request.url())) clientRequests.push(request.url());
          });
          page.on('response', response => {
            const responseUrl = response.url();
            if (response.status() >= 400) {
              nonSuccessfulResponses.push({
                url: responseUrl,
                status: response.status(),
                resourceType: response.request().resourceType(),
              });
            }
            if (isObservedClientAsset(responseUrl)) {
              clientResponses.push({ url: responseUrl, status: response.status() });
            }
          });
          page.on('requestfailed', request => {
            const failure = {
              url: request.url(),
              resourceType: request.resourceType(),
              error: request.failure()?.errorText ?? 'unknown request failure',
            };
            networkRequestFailures.push(failure);
            if (isObservedClientAsset(request.url())) {
              clientRequestFailures.push(failure);
            }
          });
          await page.addInitScript(() => {
            globalThis.__serviceShowcaseIslandModuleLoaded = false;
            globalThis.__serviceShowcaseIslandRenderAttempts = 0;
            globalThis.__serviceShowcaseInnerRenderAttempts = 0;
            globalThis.__serviceShowcaseSingletonClientAttempts = 0;
            globalThis.__serviceShowcaseSingletonClientResolved = false;
            globalThis.__serviceShowcaseHydratedCache = false;
            globalThis.__serviceShowcaseQueryClientHookAttempts = 0;
            globalThis.__serviceShowcaseQueryClientHookResolved = false;
            globalThis.__serviceShowcaseQueryClientMatchesSingleton = false;
            globalThis.__serviceShowcaseQueryClientData = null;
            globalThis.__serviceShowcaseQueryHookAttempts = 0;
            globalThis.__serviceShowcaseQueryHookResolved = false;
            globalThis.__serviceShowcaseHydrationEffectRan = false;
          });
          await page.goto(${JSON.stringify(url)});
          await page.waitForTimeout(500);

          const freshIslandMarker = await page.evaluate(() => {
            const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
            let node = walker.nextNode();
            while (node) {
              if (node.textContent?.startsWith('fresh-island:0')) {
                return node.textContent;
              }
              node = walker.nextNode();
            }
            return null;
          });
          const lab = page.locator('#service-showcase-lab');
          const labFound = await lab.count() > 0;
          const beforeClick = labFound
            ? {
              hydrated: await lab.getAttribute('data-hydrated'),
              hydratedCache: await lab.getAttribute('data-hydrated-cache'),
              queryClient: await lab.getAttribute('data-query-client'),
              row: await page.locator('#service-showcase-row').textContent(),
              queryClientData: await page.evaluate(
                () => globalThis.__serviceShowcaseQueryClientData ?? null
              ),
            }
            : null;

          if (labFound) {
            await page.getByRole('button', { name: 'Rename fixture row' }).click();
            await page.waitForTimeout(100);
          }

          const clientExecution = await page.evaluate(() => ({
            moduleLoaded: globalThis.__serviceShowcaseIslandModuleLoaded === true,
            islandRenderAttempts: Number(
              globalThis.__serviceShowcaseIslandRenderAttempts ?? 0
            ),
            innerRenderAttempts: Number(
              globalThis.__serviceShowcaseInnerRenderAttempts ?? 0
            ),
            singletonClientAttempts: Number(
              globalThis.__serviceShowcaseSingletonClientAttempts ?? 0
            ),
            singletonClientResolved:
              globalThis.__serviceShowcaseSingletonClientResolved === true,
            hydratedCache: globalThis.__serviceShowcaseHydratedCache === true,
            queryClientHookAttempts: Number(
              globalThis.__serviceShowcaseQueryClientHookAttempts ?? 0
            ),
            queryClientHookResolved:
              globalThis.__serviceShowcaseQueryClientHookResolved === true,
            queryClientMatchesSingleton:
              globalThis.__serviceShowcaseQueryClientMatchesSingleton === true,
            queryClientData: globalThis.__serviceShowcaseQueryClientData ?? null,
            queryHookAttempts: Number(
              globalThis.__serviceShowcaseQueryHookAttempts ?? 0
            ),
            queryHookResolved: globalThis.__serviceShowcaseQueryHookResolved === true,
            hydrationEffectRan:
              globalThis.__serviceShowcaseHydrationEffectRan === true,
          }));

          return {
            freshIslandMarker,
            labFound,
            beforeClick,
            rowAfterClick: labFound
              ? await page.locator('#service-showcase-row').textContent()
              : null,
            clientExecution,
            clientRequests,
            clientResponses,
            clientRequestFailures,
            nonSuccessfulResponses,
            networkRequestFailures,
            consoleErrors,
            runtimeErrors,
          };
        }`,
      ], playwrightOutput);
      const browserEvidence = JSON.parse(result.trim()) as {
        readonly freshIslandMarker: string | null;
        readonly labFound: boolean;
        readonly beforeClick: {
          readonly hydrated: string | null;
          readonly hydratedCache: string | null;
          readonly queryClient: string | null;
          readonly row: string | null;
          readonly queryClientData: string | null;
        } | null;
        readonly rowAfterClick: string | null;
        readonly clientExecution: {
          readonly moduleLoaded: boolean;
          readonly islandRenderAttempts: number;
          readonly innerRenderAttempts: number;
          readonly singletonClientAttempts: number;
          readonly singletonClientResolved: boolean;
          readonly hydratedCache: boolean;
          readonly queryClientHookAttempts: number;
          readonly queryClientHookResolved: boolean;
          readonly queryClientMatchesSingleton: boolean;
          readonly queryClientData: string | null;
          readonly queryHookAttempts: number;
          readonly queryHookResolved: boolean;
          readonly hydrationEffectRan: boolean;
        };
        readonly clientRequests: readonly string[];
        readonly clientResponses: readonly {
          readonly url: string;
          readonly status: number;
        }[];
        readonly clientRequestFailures: readonly {
          readonly url: string;
          readonly error: string;
        }[];
        readonly nonSuccessfulResponses: readonly {
          readonly url: string;
          readonly status: number;
          readonly resourceType: string;
        }[];
        readonly networkRequestFailures: readonly {
          readonly url: string;
          readonly resourceType: string;
          readonly error: string;
        }[];
        readonly consoleErrors: readonly {
          readonly text: string;
          readonly url: string;
          readonly lineNumber: number;
          readonly columnNumber: number;
        }[];
        readonly runtimeErrors: readonly string[];
      };

      const browserVerdict = {
        labFound: browserEvidence.labFound,
        hydrated: browserEvidence.beforeClick?.hydrated === 'true',
        hydratedCache: browserEvidence.beforeClick?.hydratedCache === 'true',
        queryClientDomMarker: browserEvidence.beforeClick?.queryClient === 'true',
        initialRow: browserEvidence.beforeClick?.row === 'Server row',
        interactiveClick: browserEvidence.rowAfterClick === 'Hydrated row',
        clientEntryRequested: browserEvidence.clientRequests.some((url) =>
          url.includes('/entrypoints/internal-client.ts')
        ),
        islandEntryRequested: browserEvidence.clientRequests.some((url) =>
          url.includes('ServiceShowcaseLab')
        ),
        clientEntryLoaded: browserEvidence.clientResponses.some((response) =>
          response.url.includes('/entrypoints/internal-client.ts') && response.status < 400
        ),
        islandEntryLoaded: browserEvidence.clientResponses.some((response) =>
          response.url.includes('ServiceShowcaseLab') && response.status < 400
        ),
        moduleLoaded: browserEvidence.clientExecution.moduleLoaded,
        islandRenderAttempted: browserEvidence.clientExecution.islandRenderAttempts > 0,
        providerChildRendered: browserEvidence.clientExecution.innerRenderAttempts > 0,
        singletonClientAttempted: browserEvidence.clientExecution.singletonClientAttempts > 0,
        singletonClientResolved: browserEvidence.clientExecution.singletonClientResolved,
        hydratedCacheInClient: browserEvidence.clientExecution.hydratedCache,
        queryClientHookAttempted: browserEvidence.clientExecution.queryClientHookAttempts > 0,
        queryClientHookResolved: browserEvidence.clientExecution.queryClientHookResolved,
        queryClientMatchesSingleton: browserEvidence.clientExecution.queryClientMatchesSingleton,
        queryClientDataBeforeClick: browserEvidence.beforeClick?.queryClientData,
        queryClientDataAfterClick: browserEvidence.clientExecution.queryClientData,
        queryHookAttempted: browserEvidence.clientExecution.queryHookAttempts > 0,
        queryHookResolved: browserEvidence.clientExecution.queryHookResolved,
        hydrationEffectRan: browserEvidence.clientExecution.hydrationEffectRan,
        clientRequestFailures: browserEvidence.clientRequestFailures,
        nonSuccessfulResponses: browserEvidence.nonSuccessfulResponses,
        networkRequestFailures: browserEvidence.networkRequestFailures,
        consoleErrors: browserEvidence.consoleErrors,
        runtimeErrors: browserEvidence.runtimeErrors,
      };

      assertEquals(
        { served: servedEvidence, browser: browserVerdict },
        {
          served: {
            directFreshIslandMarker: true,
            directInitialRowReached: true,
            freshIslandMarker: true,
            clientBootImport: true,
            layerReached: true,
            layoutReached: true,
            initialRowReached: true,
          },
          browser: {
            labFound: true,
            hydrated: true,
            hydratedCache: true,
            queryClientDomMarker: true,
            initialRow: true,
            interactiveClick: true,
            clientEntryRequested: true,
            islandEntryRequested: true,
            clientEntryLoaded: true,
            islandEntryLoaded: true,
            moduleLoaded: true,
            islandRenderAttempted: true,
            providerChildRendered: true,
            singletonClientAttempted: true,
            singletonClientResolved: true,
            hydratedCacheInClient: true,
            queryClientHookAttempted: true,
            queryClientHookResolved: true,
            queryClientMatchesSingleton: true,
            queryClientDataBeforeClick: 'Server row',
            queryClientDataAfterClick: 'Hydrated row',
            queryHookAttempted: true,
            queryHookResolved: true,
            hydrationEffectRan: true,
            clientRequestFailures: [],
            nonSuccessfulResponses: [],
            networkRequestFailures: [],
            consoleErrors: [],
            runtimeErrors: [],
          },
        },
        JSON.stringify({ servedEvidence, browserEvidence }, null, 2),
      );
    } finally {
      await runPlaywright(
        ['-s', SHOWCASE_ISLAND_SESSION, 'close'],
        playwrightOutput,
        false,
      );
      await stopVite(vite);
      await Deno.remove(playwrightOutput, { recursive: true });
    }
  },
});
