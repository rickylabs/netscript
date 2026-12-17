import { assertEquals } from '@std/assert';
import { fromFileUrl } from '@std/path';

import {
  reservePort,
  runPlaywright,
  startLockedVite,
  stopVite,
} from './_fixtures/browser-runtime.ts';

const PLAYWRIGHT_SESSION = 'netscript-fresh-query-hydration-age';
const FIXTURE_ROOT = fromFileUrl(
  new URL('./fixtures/query-hydration-age-browser/', import.meta.url),
);
const VITE_STARTUP_TIMEOUT_MS = 60_000;
const VITE_STARTUP_POLL_INTERVAL_MS = 100;
const FIXTURE_OUTPUT_LIMIT = 16_384;
const HYDRATION_EVIDENCE_MARKER = 'query-hydration-evidence:';

Deno.test({
  name: 'browser: public query wrapper preserves old and fresh server snapshot ages',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const baseUrl = `http://127.0.0.1:${port}/`;
    const playwrightOutput = await Deno.makeTempDir({ prefix: 'netscript-query-age-browser-' });
    const vite = startLockedVite(FIXTURE_ROOT, port, 'piped');
    const viteOutput = captureProcessOutput(vite);

    try {
      await waitForServer(baseUrl, vite, viteOutput);
      await runPlaywright([
        '-s',
        PLAYWRIGHT_SESSION,
        'open',
        `${baseUrl}?hydrationNow=${Date.now()}`,
      ], playwrightOutput);
      // Compare snapshots on the same clock as SSR. Hydration preserves
      // existing attributes, including a server's stale optimistic state.
      const hydrationNow = Date.now();
      const result = await runPlaywright([
        '--raw',
        '-s',
        PLAYWRIGHT_SESSION,
        'run-code',
        `async page => {
          await page.addInitScript(now => {
            Date.now = () => now;
          }, ${hydrationNow});

          async function observe(mode) {
            const response = await page.goto(
              ${JSON.stringify(baseUrl)} +
                '?mode=' + mode + '&hydrationNow=' + ${hydrationNow},
            );
            const serverHtml = await response.text();
            for (const flag of ['fetching', 'refetching']) {
              const expected = 'data-' + flag + '="' + String(mode === 'old') + '"';
              if (!serverHtml.includes(expected)) throw new Error('SSR ' + mode + ' expected ' + expected);
            }
            const root = page.locator('main[data-hydrated="true"]');
            await root.waitFor();
            const freshIslandElement = await root.evaluate(element =>
              element.closest('fresh-island, [data-fresh-island]')?.tagName.toLowerCase() ?? null
            );
            const queryClientFound =
              await root.getAttribute('data-query-client-found') === 'true';
            const interactionCount = Number(
              await root.getAttribute('data-interaction-count'),
            );
            await page.getByRole('button', {
              name: 'Prove query island interactivity',
            }).click();
            await page.waitForFunction(expected =>
              document.querySelector('main')?.getAttribute('data-interaction-count') ===
                String(expected), interactionCount + 1
            );
            const islandInteractive = Number(
              await root.getAttribute('data-interaction-count'),
            ) === interactionCount + 1;
            if (mode === 'old') {
              await page.waitForFunction(() =>
                document.querySelector('main')?.getAttribute('data-query-count') === '1'
              );
            } else {
              await page.waitForTimeout(250);
            }
            return {
              hydration: {
                freshIslandElement,
                queryClientFound,
                islandHydrated: await root.getAttribute('data-hydrated') === 'true',
                islandInteractive,
              },
              age: {
                snapshot: await page.locator('#snapshot').textContent(),
                count: Number(await root.getAttribute('data-query-count')),
                fetching: await root.getAttribute('data-fetching'),
                refetching: await root.getAttribute('data-refetching'),
                updatedAt: Number(await root.getAttribute('data-updated-at')),
                expectedUpdatedAt: Number(await root.getAttribute('data-expected-updated-at')),
              },
            };
          }

          return {
            old: await observe('old'),
            fresh: await observe('fresh'),
          };
        }`,
      ], playwrightOutput);
      const evidence = JSON.parse(result.trim()) as {
        readonly old: Observation;
        readonly fresh: Observation;
      };

      console.log(`${HYDRATION_EVIDENCE_MARKER}${
        JSON.stringify({
          old: evidence.old.hydration,
          fresh: evidence.fresh.hydration,
        })
      }`);
      assertHydrationEvidence(evidence.old.hydration, 'old');
      assertHydrationEvidence(evidence.fresh.hydration, 'fresh');
      assertEquals(evidence.old.age, {
        snapshot: 'server snapshot',
        count: 1,
        fetching: 'true',
        refetching: 'true',
        updatedAt: hydrationNow - 60_000,
        expectedUpdatedAt: hydrationNow - 60_000,
      });
      assertEquals(evidence.fresh.age, {
        snapshot: 'server snapshot',
        count: 0,
        fetching: 'false',
        refetching: 'false',
        updatedAt: hydrationNow,
        expectedUpdatedAt: hydrationNow,
      });
    } finally {
      await runPlaywright(['-s', PLAYWRIGHT_SESSION, 'close'], playwrightOutput, false);
      await stopVite(vite);
      await viteOutput.done;
      await Deno.remove(playwrightOutput, { recursive: true });
    }
  },
});

interface Observation {
  readonly hydration: HydrationEvidence;
  readonly age: SnapshotAgeEvidence;
}

interface HydrationEvidence {
  readonly freshIslandElement: string | null;
  readonly queryClientFound: boolean;
  readonly islandHydrated: boolean;
  readonly islandInteractive: boolean;
}

interface SnapshotAgeEvidence {
  readonly snapshot: string | null;
  readonly count: number;
  readonly fetching: string | null;
  readonly refetching: string | null;
  readonly updatedAt: number;
  readonly expectedUpdatedAt: number;
}

function assertHydrationEvidence(evidence: HydrationEvidence, mode: string): void {
  assertEquals(evidence.freshIslandElement, 'main', `${mode}: freshIslandElement`);
  assertEquals(evidence.queryClientFound, true, `${mode}: queryClientFound`);
  assertEquals(evidence.islandHydrated, true, `${mode}: islandHydrated`);
  assertEquals(evidence.islandInteractive, true, `${mode}: islandInteractive`);
}

interface ProcessOutputCapture {
  readonly stdout: StreamOutputCapture;
  readonly stderr: StreamOutputCapture;
  readonly done: Promise<void>;
}

interface StreamOutputCapture {
  readonly done: Promise<void>;
  snapshot(): string;
}

async function waitForServer(
  url: string,
  child: Deno.ChildProcess,
  output: ProcessOutputCapture,
): Promise<void> {
  const deadline = performance.now() + VITE_STARTUP_TIMEOUT_MS;

  while (performance.now() < deadline) {
    const remaining = deadline - performance.now();
    const status = await Promise.race([
      child.status,
      new Promise<undefined>((resolve) =>
        setTimeout(
          () => resolve(undefined),
          Math.min(VITE_STARTUP_POLL_INTERVAL_MS, remaining),
        )
      ),
    ]);
    if (status) {
      await output.done;
      throw new Error(
        `Vite fixture exited before startup (${status.code})\n${formatFixtureOutput(output)}`,
      );
    }

    const fetchBudget = deadline - performance.now();
    if (fetchBudget <= 0) break;

    try {
      const response = await fetch(`${url}?hydrationNow=${Date.now()}`, {
        signal: AbortSignal.timeout(
          Math.max(1, Math.min(VITE_STARTUP_POLL_INTERVAL_MS, fetchBudget)),
        ),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The fixture is still starting.
    }
  }

  throw new Error(
    `Timed out waiting ${VITE_STARTUP_TIMEOUT_MS} ms for ${url}\n${formatFixtureOutput(output)}`,
  );
}

function captureProcessOutput(child: Deno.ChildProcess): ProcessOutputCapture {
  const stdout = captureStreamOutput(child.stdout);
  const stderr = captureStreamOutput(child.stderr);

  return {
    stdout,
    stderr,
    done: Promise.all([stdout.done, stderr.done]).then(() => undefined),
  };
}

function captureStreamOutput(stream: ReadableStream<Uint8Array>): StreamOutputCapture {
  const decoder = new TextDecoder();
  let captured = '';
  let truncated = false;

  const append = (value: string) => {
    captured += value;
    if (captured.length > FIXTURE_OUTPUT_LIMIT) {
      captured = captured.slice(-FIXTURE_OUTPUT_LIMIT);
      truncated = true;
    }
  };

  const done = (async () => {
    try {
      for await (const chunk of stream) {
        append(decoder.decode(chunk, { stream: true }));
      }
      append(decoder.decode());
    } catch (error) {
      append(`\n[fixture output capture failed: ${String(error)}]`);
    }
  })();

  return {
    done,
    snapshot() {
      const prefix = truncated ? `[truncated to last ${FIXTURE_OUTPUT_LIMIT} characters]\n` : '';
      return `${prefix}${captured}`;
    },
  };
}

function formatFixtureOutput(output: ProcessOutputCapture): string {
  return [
    'Fixture stdout:',
    output.stdout.snapshot() || '<empty>',
    'Fixture stderr:',
    output.stderr.snapshot() || '<empty>',
  ].join('\n');
}
