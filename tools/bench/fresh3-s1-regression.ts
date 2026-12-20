/**
 * RFC 0017 S7 reproducible Track S1 Fresh 3 regression & causal A/B benchmark runner.
 *
 * Scaffolds a local-source `@netscript/fresh` + `_app.tsx` + `<SidebarShell>` Track S1
 * 50-chirp app, builds with Nitro (`deno-server` or `node-server`), and measures:
 * - Clean build time (median of 5 cold `deno task build` runs)
 * - Functional S1 checks (`/up`, `/`, `/chirps/:id` 200/404, `/stream?delayMs=150`, `/events` + `/publish`)
 * - Streaming TTFC (median of 20 `GET /stream?delayMs=150` runs)
 * - SSR throughput via `autocannon -c 16 -d 10 --warmup [-c 4 -d 2]` (median of 3 runs)
 * - Causal single-pass vs two-pass A/B (`NETSCRIPT_FRESH_SSR_PASSES=1` vs `2`)
 * - Peak memory (`docker stats` 200 ms polling in DinD mode, or `/proc/<pid>/status` VmRSS locally)
 * - Client JS gzip payload & Chromium 156 Lighthouse (`chirper-wave2-lighthouse:latest` in DinD mode)
 *
 * Usage:
 *   deno run --allow-all tools/bench/fresh3-s1-regression.ts --preset deno-server --port 18080
 *   deno run --allow-all tools/bench/fresh3-s1-regression.ts --ab-single-pass --preset deno-server
 *   deno run --allow-all tools/bench/fresh3-s1-regression.ts --dind --ab-single-pass --preset deno-server
 *
 * @module
 */
import { parseArgs } from 'node:util';
import { fromFileUrl, join } from '@std/path';
import { glob } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const REPO_ROOT = fromFileUrl(new URL('../../', import.meta.url));
const LIGHTHOUSE_IMAGE = 'chirper-wave2-lighthouse:latest';
const AUTOCANNON_SPEC = 'npm:autocannon@9.0.0';

/** Binding RFC 0017 S7 Track S1 DinD performance thresholds. */
export interface S7BindingThresholds {
  readonly cleanBuildMsMax: number;
  readonly ssrRpsMin: number;
  readonly ttfcMsMax: number;
  readonly clientJsGzipKBMax: number;
  readonly peakMemoryMiBMax: number;
  readonly coldLighthousePerfMin: number;
  readonly abSpeedupRatioMin: number;
}

/** Binding RFC 0017 S7 Track S1 thresholds for `@netscript/fresh-runtime` on Deno. */
export const S7_BINDING_THRESHOLDS: S7BindingThresholds = Object.freeze({
  cleanBuildMsMax: 2500,
  ssrRpsMin: 850,
  ttfcMsMax: 7.0,
  clientJsGzipKBMax: 27.0,
  peakMemoryMiBMax: 165,
  coldLighthousePerfMin: 99,
  abSpeedupRatioMin: 1.5,
});

interface CmdOutput {
  code: number;
  stdout: string;
  stderr: string;
}

interface AutocannonRun {
  rps: number;
  p50Ms: number;
  p99Ms: number;
  errors: number;
  non2xx: number;
  requestsTotal: number;
}

interface StreamSummary {
  trials: number;
  ttfcMedianMs: number;
  ttfcP95Ms: number;
  completeMedianMs: number;
  allShellBeforeDeferred: boolean;
}

interface PassBenchmark {
  passes: 1 | 2;
  runs: AutocannonRun[];
  medianRps: number;
  medianP50Ms: number;
  medianP99Ms: number;
  peakMemoryMiB: number;
  idleMemoryMiB: number;
  memorySamples: number;
  totalErrors: number;
}

interface AssetMeasurement {
  rawKB: number;
  gzipKB: number;
  files: { path: string; rawBytes: number; gzipBytes: number }[];
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Number(raw.toFixed(2));
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = ((sorted.length - 1) * p) / 100;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const raw = lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
  return Number(raw.toFixed(2));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runCmd(
  cmd: readonly string[],
  opts: { cwd?: string; env?: Record<string, string> } = {},
): Promise<CmdOutput> {
  const out = await new Deno.Command(cmd[0]!, {
    args: cmd.slice(1),
    cwd: opts.cwd,
    env: opts.env,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const dec = new TextDecoder();
  return {
    code: out.code,
    stdout: dec.decode(out.stdout),
    stderr: dec.decode(out.stderr),
  };
}

async function mustCmd(
  cmd: readonly string[],
  opts: { cwd?: string; env?: Record<string, string> } = {},
): Promise<CmdOutput> {
  const res = await runCmd(cmd, opts);
  if (res.code !== 0) {
    throw new Error(
      `Command failed (${res.code}): ${cmd.join(' ')}\nSTDOUT:\n${
        res.stdout.slice(-2000)
      }\nSTDERR:\n${res.stderr.slice(-3000)}`,
    );
  }
  return res;
}

function parseSizeToMiB(raw: string): number {
  const match = raw.trim().match(/^([\d.]+)\s*([A-Za-z]+)$/);
  if (!match) return 0;
  const value = Number.parseFloat(match[1]!);
  const unit = match[2]!.toLowerCase();
  if (!Number.isFinite(value)) return 0;
  if (unit === 'b') return value / (1024 * 1024);
  if (unit === 'kib') return value / 1024;
  if (unit === 'kb') return (value * 1000) / (1024 * 1024);
  if (unit === 'mib') return value;
  if (unit === 'mb') return (value * 1000 * 1000) / (1024 * 1024);
  if (unit === 'gib') return value * 1024;
  if (unit === 'gb') return (value * 1000 * 1000 * 1000) / (1024 * 1024);
  return 0;
}

async function readLocalRssMiB(pid: number): Promise<number> {
  try {
    const status = await Deno.readTextFile(`/proc/${pid}/status`);
    const m = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    if (!m) return 0;
    return Number((Number.parseInt(m[1]!, 10) / 1024).toFixed(2));
  } catch {
    return 0;
  }
}

async function readDockerMemMiB(
  containerName: string,
  dockerEnv: Record<string, string>,
): Promise<number> {
  const res = await runCmd(
    ['docker', 'stats', '--no-stream', '--format', '{{.MemUsage}}', containerName],
    { env: dockerEnv },
  );
  if (res.code !== 0) return 0;
  const used = res.stdout.trim().split('/')[0]?.trim() ?? '';
  return Number(parseSizeToMiB(used).toFixed(2));
}

function startMemorySampler(readFn: () => Promise<number>, intervalMs = 200): {
  stop: () => Promise<{ peakMiB: number; samples: number }>;
} {
  let active = true;
  let peakMiB = 0;
  let samples = 0;
  const loop = (async () => {
    while (active) {
      const mib = await readFn();
      if (mib > 0) {
        samples++;
        if (mib > peakMiB) peakMiB = mib;
      }
      if (active) await sleep(intervalMs);
    }
  })();
  return {
    async stop() {
      active = false;
      await loop;
      return { peakMiB: Number(peakMiB.toFixed(2)), samples };
    },
  };
}

async function waitForHttp200(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  let lastError = 'no response';
  while (performance.now() < deadline) {
    try {
      const res = await fetch(url);
      await res.arrayBuffer();
      if (res.status === 200) return;
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(50);
  }
  throw new Error(`Timed out waiting for 200 from ${url}: ${lastError}`);
}

/** Write the Track S1 50-chirp fixture onto a freshly scaffolded NetScript Fresh 3 app. */
async function installS1Fixture(appDir: string): Promise<void> {
  // Trim starter demo pages/islands so build timing and bundle payloads measure Track S1 only.
  for (
    const unused of [
      'routes/dashboard.tsx',
      'routes/examples',
      'routes/health.tsx',
      'routes/records',
      'routes/settings.tsx',
      'routes/sign-in.tsx',
      'routes/(design)',
      'routes/(_components)',
      'routes/(_shared)',
      'islands/RecordTable.tsx',
      'islands/SettingsForm.tsx',
      'islands/WorkspaceCommands.tsx',
      'islands/ui/DesktopOnly.tsx',
      'islands/ui/Toast.tsx',
    ]
  ) {
    await Deno.remove(join(appDir, unused), { recursive: true }).catch(() => {});
  }
  await Deno.mkdir(join(appDir, 'routes/chirps'), { recursive: true });
  await Deno.mkdir(join(appDir, 'islands'), { recursive: true });
  await Deno.mkdir(join(appDir, 'lib'), { recursive: true });

  await Deno.writeTextFile(
    join(appDir, 'lib/chirps.ts'),
    `/** Seeded Chirper dataset and in-memory SSE event broker for Track S1. */

export interface S1Chirp {
  readonly id: number;
  readonly text: string;
  readonly author: string;
}

export interface PublishedChirpEvent {
  readonly seq: number;
  readonly text: string;
  readonly author: string;
}

export const SEEDED_CHIRPS: readonly S1Chirp[] = Array.from({ length: 50 }, (_, index) => {
  const id = index + 1;
  const authorIndex = 1 + ((id - 1) % 10);
  return {
    id,
    text: \`Chirp \${id}\`,
    author: \`author\${authorIndex}\`,
  };
});

export function getSeededChirpById(id: number): S1Chirp | undefined {
  if (!Number.isInteger(id) || id < 1 || id > SEEDED_CHIRPS.length) {
    return undefined;
  }
  return SEEDED_CHIRPS[id - 1];
}

type SseListener = (frame: string) => void;

let nextSeq = 0;
const listeners = new Set<SseListener>();

export function subscribeSseEvents(listener: SseListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishChirpEvent(text: string, author = 'author1'): PublishedChirpEvent {
  const seq = ++nextSeq;
  const payload: PublishedChirpEvent = { seq, text, author };
  const frame = \`id: \${seq}\\ndata: \${JSON.stringify(payload)}\\n\\n\`;
  for (const listener of listeners) {
    listener(frame);
  }
  return payload;
}
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'lib/defer.tsx'),
    `import type { ComponentChildren, VNode } from 'preact';
import { Suspense } from 'preact/compat';
import { createStreamingResponse as netscriptStreamingResponse } from '@netscript/fresh/server';

type PromiseState<T> =
  | { status: 'pending'; promise: Promise<T> }
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown };

const promiseStateCache = new WeakMap<Promise<unknown>, PromiseState<unknown>>();

export function usePromise<T>(promise: Promise<T>): T {
  let state = promiseStateCache.get(promise) as PromiseState<T> | undefined;
  if (!state) {
    state = { status: 'pending', promise };
    promiseStateCache.set(promise, state);
    promise.then(
      (value) => {
        promiseStateCache.set(promise, { status: 'fulfilled', value });
      },
      (reason: unknown) => {
        promiseStateCache.set(promise, { status: 'rejected', reason });
      },
    );
  }
  if (state.status === 'fulfilled') return state.value;
  if (state.status === 'rejected') throw state.reason;
  throw state.promise;
}

export interface DeferredProps<T> {
  promise: Promise<T>;
  fallback?: ComponentChildren;
  children: (data: T) => ComponentChildren;
}

function DeferredInner<T>(
  { promise, children }: { promise: Promise<T>; children: (data: T) => ComponentChildren },
) {
  const data = usePromise(promise);
  return <>{children(data)}</>;
}

export function Deferred<T>({ promise, fallback, children }: DeferredProps<T>) {
  return (
    <Suspense fallback={fallback ?? null}>
      <DeferredInner promise={promise}>{children}</DeferredInner>
    </Suspense>
  );
}

export function createStreamingResponse(vnode: VNode, signal?: AbortSignal, status = 200): Response {
  return netscriptStreamingResponse(vnode, {
    signal,
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-content-type-options': 'nosniff',
    },
  });
}
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'islands/ChirpFeed.tsx'),
    `import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { Badge } from '@app/components/ui/badge.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { Label } from '@app/components/ui/label.tsx';
import type { PublishedChirpEvent, S1Chirp } from '@app/lib/chirps.ts';

interface ChirpFeedProps {
  readonly initialChirps: readonly S1Chirp[];
}

export default function ChirpFeed({ initialChirps }: ChirpFeedProps) {
  const filter = useSignal('');
  const liveItems = useSignal<readonly PublishedChirpEvent[]>([]);

  useEffect(() => {
    const source = new EventSource('/events');
    source.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as PublishedChirpEvent;
        if (parsed && typeof parsed.text === 'string') {
          liveItems.value = [...liveItems.value, parsed];
        }
      } catch {
        // Ignore keepalive frames.
      }
    };
    return () => {
      source.close();
    };
  }, []);

  const needle = filter.value.trim().toLowerCase();
  const visible = needle.length === 0
    ? initialChirps
    : initialChirps.filter(
      (chirp) =>
        chirp.text.toLowerCase().includes(needle) ||
        chirp.author.toLowerCase().includes(needle),
    );

  return (
    <section aria-label='Chirper timeline controls and feed' class='space-y-4'>
      <Card>
        <div class='p-4 flex flex-wrap items-end justify-between gap-4'>
          <div class='flex-1 min-w-[220px] space-y-1'>
            <Label htmlFor='chirp-filter'>Filter chirps</Label>
            <Input
              id='chirp-filter'
              data-testid='filter-input'
              type='search'
              value={filter.value}
              onInput={(event) => {
                filter.value = event.currentTarget.value;
              }}
              placeholder='Filter by text or author (e.g. author1)'
            />
          </div>
          <div class='flex items-center gap-2 text-sm text-ns-fg'>
            <span>Visible chirps:</span>
            <Badge variant='secondary'>
              <span data-testid='visible-count'>{visible.length}</span>
            </Badge>
          </div>
        </div>
      </Card>

      <Card>
        <div class='p-4 space-y-2'>
          <h2 class='text-base font-semibold text-ns-fg'>Live Feed</h2>
          <div
            data-testid='live-feed'
            aria-live='polite'
            class='space-y-1 text-sm text-ns-fg min-h-[1.5rem]'
          >
            {liveItems.value.length === 0
              ? <span>Waiting for live chirps...</span>
              : liveItems.value.map((item) => (
                <div key={item.seq} class='py-1 border-b border-ns-border'>
                  <strong>{item.author}</strong>: {item.text} (#{item.seq})
                </div>
              ))}
          </div>
        </div>
      </Card>

      <ul data-testid='chirp-list' class='space-y-2 list-none p-0 m-0'>
        {visible.map((chirp) => (
          <li key={chirp.id} data-testid='chirp-item'>
            <Card>
              <div class='p-3 flex items-center justify-between gap-4'>
                <div class='space-y-1'>
                  <p class='font-medium text-ns-fg'>
                    <a href={\`/chirps/\${chirp.id}\`} class='underline text-ns-fg'>
                      {chirp.text}
                    </a>
                  </p>
                  <p class='text-sm text-ns-muted-fg'>{chirp.author}</p>
                </div>
                <Badge variant='primary'>#{chirp.id}</Badge>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
`,
  );

  // Use the scaffolded _app.tsx structure without external Google Fonts requests so
  // offline DinD Lighthouse measurements are deterministic and self-contained.
  await Deno.writeTextFile(
    join(appDir, 'routes/_app.tsx'),
    `import { define } from '@app/utils.ts';

const THEME_INIT_SCRIPT =
  \`(function(){var t;try{t=localStorage.getItem('ns-theme')}catch(e){}if(t!=='light'&&t!=='dark'){t='light'}document.documentElement.setAttribute('data-scheme',t)})()\`;

export default define.page(function AppShell({ Component }) {
  return (
    <html
      lang='en'
      data-theme='studio-utility'
      data-scheme='light'
      data-density='compact'
    >
      <head>
        <meta charSet='utf-8' />
        <meta name='viewport' content='width=device-width, initial-scale=1.0' />
        <meta
          name='description'
          content='Chirper timeline built on NetScript Fresh 3, Vite 8, and Nitro v3 SSR with island hydration, streaming, and SSE live updates.'
        />
        <title>Chirper — NetScript Fresh 3</title>
        <link rel='icon' href='data:,' />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body f-client-nav>
        <a href='#workspace-content' class='ns-skip-link'>
          Skip to main content
        </a>
        <Component />
      </body>
    </html>
  );
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/_layout.tsx'),
    `import { Partial } from '@netscript/fresh-runtime/runtime';
import ThemeToggle from '@app/islands/ui/ThemeToggle.tsx';
import SidebarToggle from '@app/islands/ui/SidebarToggle.tsx';
import { Breadcrumb, SidebarShell } from '@app/components/ui/mod.ts';
import { appTheme } from '@app/lib/theme.ts';
import { define } from '@app/utils.ts';

function navIcon() {
  return (
    <svg
      width='16'
      height='16'
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      stroke-width='1.5'
      stroke-linecap='round'
      stroke-linejoin='round'
      aria-hidden='true'
    >
      <path d='M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z' />
    </svg>
  );
}

const navigation = [
  { href: '/', label: 'Timeline' },
  { href: '/stream', label: 'Activity Stream' },
];

export default define.layout(function RootLayout({ Component, url }) {
  const current = navigation.find((item) => item.href === url.pathname)?.label ?? 'Timeline';
  return (
    <Partial name='page'>
      <SidebarShell
        pathname={url.pathname}
        contentId='workspace-content'
        navigation={[
          {
            label: 'Chirper',
            items: navigation.map((item) => ({
              ...item,
              icon: navIcon(),
            })),
          },
        ]}
        brand={
          <a class='workspace-brand' href='/'>
            <span class='workspace-mark' aria-hidden='true'>N</span>
            Chirper
          </a>
        }
        topbarStart={
          <>
            <SidebarToggle />
            <Breadcrumb items={[{ label: 'Chirper', href: '/' }, { label: current }]} />
          </>
        }
        topbarEnd={<ThemeToggle />}
        footer={
          <div class='ns-dashboard__sidebar-env'>
            <span>{appTheme().label}</span>
          </div>
        }
      >
        <Component />
      </SidebarShell>
    </Partial>
  );
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/index.tsx'),
    `import { define } from '@app/utils.ts';
import { PageHeader } from '@app/components/ui/mod.ts';
import { SEEDED_CHIRPS } from '@app/lib/chirps.ts';
import ChirpFeed from '@app/islands/ChirpFeed.tsx';

export const handler = define.handlers({
  GET() {
    return {
      data: undefined,
      headers: { 'cache-control': 'no-cache' },
    };
  },
});

export default define.page(function HomePage() {
  return (
    <div class='workspace-page space-y-4'>
      <PageHeader class='workspace-heading'>
        <PageHeader.Layout>
          <PageHeader.Main>
            <PageHeader.Intro>
              <h1>Chirper Timeline</h1>
              <p>
                Deterministic 50-chirp NetScript Fresh 3 SSR timeline with island filtering and live
                SSE.
              </p>
            </PageHeader.Intro>
          </PageHeader.Main>
        </PageHeader.Layout>
      </PageHeader>
      <ChirpFeed initialChirps={SEEDED_CHIRPS} />
    </div>
  );
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/chirps/[id].tsx'),
    `import { define } from '@app/utils.ts';
import { Badge, Button, Card, PageHeader } from '@app/components/ui/mod.ts';
import { getSeededChirpById, type S1Chirp } from '@app/lib/chirps.ts';

export const handler = define.handlers({
  GET(ctx) {
    const id = Number(ctx.params.id);
    const chirp = getSeededChirpById(id);
    if (!chirp) {
      return new Response(
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Chirp Not Found</title></head><body><main><h1>Chirp not found</h1><p>No chirp found for requested id.</p><a href="/">Back to timeline</a></main></body></html>',
        {
          status: 404,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        },
      );
    }
    return { data: { chirp } };
  },
});

export default define.page<{ chirp: S1Chirp }>(function ChirpDetailPage({ data }) {
  const { chirp } = data;
  return (
    <div class='workspace-page space-y-4'>
      <PageHeader class='workspace-heading'>
        <PageHeader.Layout>
          <PageHeader.Main>
            <PageHeader.Intro>
              <h1>{chirp.text}</h1>
              <p>Posted by {chirp.author}</p>
            </PageHeader.Intro>
          </PageHeader.Main>
          <PageHeader.Actions>
            <Button type='link' href='/' variant='outline'>
              Back to timeline
            </Button>
          </PageHeader.Actions>
        </PageHeader.Layout>
      </PageHeader>
      <Card>
        <div class='p-4 space-y-2 text-ns-fg'>
          <div class='flex items-center gap-2'>
            <Badge variant='secondary'>ID #{chirp.id}</Badge>
            <span>Author: {chirp.author}</span>
          </div>
          <p>{chirp.text}</p>
        </div>
      </Card>
    </div>
  );
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/stream.tsx'),
    `import process from 'node:process';
import { define } from '@app/utils.ts';
import { createStreamingResponse, Deferred } from '@app/lib/defer.tsx';
import { type S1Chirp, SEEDED_CHIRPS } from '@app/lib/chirps.ts';

function parseDelayMs(url: URL): number {
  const raw = url.searchParams.get('delayMs') ?? process.env.DEFER_DELAY_MS ?? '150';
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 150;
}

async function loadDeferredActivity(delayMs: number): Promise<readonly S1Chirp[]> {
  if (delayMs > 0) {
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return SEEDED_CHIRPS.slice(0, 5);
}

export const handler = define.handlers({
  GET(ctx) {
    const delayMs = parseDelayMs(ctx.url);
    const activityPromise = loadDeferredActivity(delayMs);

    return createStreamingResponse(
      <html lang='en'>
        <head>
          <meta charSet='utf-8' />
          <meta name='viewport' content='width=device-width, initial-scale=1.0' />
          <meta
            name='description'
            content='Progressive HTML streaming Chirper activity view with NetScript Fresh 3.'
          />
          <title>Chirper Stream — NetScript Fresh 3</title>
          <style>
            {\`body{font-family:system-ui,-apple-system,sans-serif;background:#ffffff;color:#202020;margin:0;padding:1.5rem;line-height:1.5}header,main{max-width:48rem;margin:0 auto}a{color:#202020}\`}
          </style>
        </head>
        <body>
          <header>
            <nav aria-label='Stream navigation'>
              <a href='/'>Back to timeline</a>
            </nav>
          </header>
          <main data-testid='stream-shell'>
            <h1>Chirper Activity Stream</h1>
            <p>Initial shell streamed immediately; deferred activity resolves asynchronously.</p>
            <Deferred
              promise={activityPromise}
              fallback={<p data-testid='stream-loading'>Loading recent activity...</p>}
            >
              {(recent) => (
                <section data-testid='deferred-activity'>
                  <h2>Recent Activity ({recent.length})</h2>
                  <ul>
                    {recent.map((chirp) => (
                      <li key={chirp.id}>
                        {chirp.text} — {chirp.author}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </Deferred>
          </main>
        </body>
      </html>,
      ctx.req.signal,
    );
  },
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/events.ts'),
    `import { define } from '@app/utils.ts';
import { subscribeSseEvents } from '@app/lib/chirps.ts';

export const handler = define.handlers({
  GET(ctx) {
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | undefined;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': connected\\n\\n'));
        unsubscribe = subscribeSseEvents((frame) => {
          try {
            controller.enqueue(encoder.encode(frame));
          } catch {
            unsubscribe?.();
            unsubscribe = undefined;
          }
        });
        ctx.req.signal.addEventListener(
          'abort',
          () => {
            unsubscribe?.();
            unsubscribe = undefined;
            try {
              controller.close();
            } catch {
              // Stream already closed.
            }
          },
          { once: true },
        );
      },
      cancel() {
        unsubscribe?.();
        unsubscribe = undefined;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      },
    });
  },
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/publish.ts'),
    `import { define } from '@app/utils.ts';
import { publishChirpEvent } from '@app/lib/chirps.ts';

export const handler = define.handlers({
  async POST(ctx) {
    let body: unknown;
    try {
      body = await ctx.req.json();
    } catch {
      return Response.json(
        { code: 'VALIDATION_ERROR', message: 'Invalid JSON body' },
        { status: 400 },
      );
    }
    const text = typeof (body as { text?: unknown })?.text === 'string'
      ? (body as { text: string }).text
      : '';
    if (!text) {
      return Response.json(
        { code: 'VALIDATION_ERROR', message: 'text is required' },
        { status: 400 },
      );
    }
    const rawAuthor = (body as { author?: unknown })?.author;
    const author = typeof rawAuthor === 'string' && rawAuthor.length > 0 ? rawAuthor : 'author1';
    const event = publishChirpEvent(text, author);
    return Response.json({ ok: true, seq: event.seq }, { status: 200 });
  },
});
`,
  );

  await Deno.writeTextFile(
    join(appDir, 'routes/up.ts'),
    `import { define } from '@app/utils.ts';

export const handler = define.handlers({
  GET() {
    return Response.json({ ok: true }, { status: 200 });
  },
});
`,
  );
}

/** Scaffold and prepare a local-source Fresh 3 Track S1 app under `parentDir`. */
async function scaffoldS1Workspace(parentDir: string): Promise<{
  workspaceDir: string;
  appDir: string;
}> {
  await mustCmd(
    [
      Deno.execPath(),
      'run',
      '--frozen',
      '-A',
      'packages/cli/bin/netscript-dev.ts',
      'init',
      's1bench',
      '--path',
      parentDir,
      '--app-name',
      'chirper',
      '--db',
      'none',
      '--no-aspire',
      '--no-git',
      '--editor',
      'none',
      '--ci',
      '--yes',
      '--force',
    ],
    { cwd: REPO_ROOT },
  );
  const workspaceDir = join(parentDir, 's1bench');
  const appDir = join(workspaceDir, 'apps/chirper');
  await Deno.copyFile(
    join(REPO_ROOT, 'packages/cli/e2e/fixtures/clean-clone-readme/deno.lock'),
    join(workspaceDir, 'deno.lock'),
  );
  await installS1Fixture(appDir);

  const entrypoints = [
    'main.ts',
    'client.ts',
    'vite.config.ts',
    '../../netscript.config.ts',
  ];
  for await (const file of glob('{islands,routes,lib}/**/*.{ts,tsx}', { cwd: appDir })) {
    entrypoints.push(file);
  }
  await mustCmd(
    [Deno.execPath(), 'install', '--entrypoint', ...entrypoints],
    { cwd: appDir },
  );
  return { workspaceDir, appDir };
}

async function cleanBuildOutput(appDir: string): Promise<void> {
  for (
    const rel of [
      '.output',
      '.fresh',
      '.nitro',
      'node_modules/.nitro',
      'node_modules/.vite',
    ]
  ) {
    await Deno.remove(join(appDir, rel), { recursive: true }).catch(() => {});
  }
}

async function measureCleanBuilds(
  appDir: string,
  preset: 'deno-server' | 'node-server' | 'bun',
  runs: number,
  extraEnv: Record<string, string> = {},
): Promise<{ trialsMs: number[]; medianMs: number }> {
  const trialsMs: number[] = [];
  for (let i = 0; i < runs; i++) {
    await cleanBuildOutput(appDir);
    const t0 = performance.now();
    await mustCmd([Deno.execPath(), 'task', 'build'], {
      cwd: appDir,
      env: { ...Deno.env.toObject(), NITRO_PRESET: preset, ...extraEnv },
    });
    trialsMs.push(Number((performance.now() - t0).toFixed(2)));
  }
  return { trialsMs, medianMs: median(trialsMs) };
}

/** Measure raw + gzip JS loaded by `GET /` (module scripts + modulepreloads + transitive imports). */
async function measureHomeJsPayload(appDir: string, homeHtml: string): Promise<AssetMeasurement> {
  const publicDir = join(appDir, '.output/public');
  const queue: string[] = [];
  const seen = new Set<string>();
  for (const match of homeHtml.matchAll(/(?:src|href)=["'](\/[^"']+\.m?js(?:\?[^"']*)?)["']/g)) {
    const clean = match[1]!.split('?')[0]!;
    if (!seen.has(clean)) {
      seen.add(clean);
      queue.push(clean);
    }
  }
  for (
    const match of homeHtml.matchAll(
      /from\s*["'](\/[^"']+\.m?js(?:\?[^"']*)?)["']/g,
    )
  ) {
    const clean = match[1]!.split('?')[0]!;
    if (!seen.has(clean)) {
      seen.add(clean);
      queue.push(clean);
    }
  }

  const files: { path: string; rawBytes: number; gzipBytes: number }[] = [];
  while (queue.length > 0) {
    const rel = queue.shift()!;
    const abs = join(publicDir, rel.replace(/^\/+/, ''));
    let bytes: Uint8Array;
    try {
      bytes = await Deno.readFile(abs);
    } catch {
      continue;
    }
    const gz = gzipSync(bytes);
    files.push({ path: rel, rawBytes: bytes.byteLength, gzipBytes: gz.byteLength });
    const text = new TextDecoder().decode(bytes);
    const dir = rel.slice(0, rel.lastIndexOf('/') + 1);
    for (
      const imp of text.matchAll(
        /(?:import|export)\s*(?:[^"'`]*?from\s*)?["'](\.[^"']+\.m?js)["']/g,
      )
    ) {
      const resolved = new URL(imp[1]!, `http://bench.local${dir}`).pathname;
      if (!seen.has(resolved)) {
        seen.add(resolved);
        queue.push(resolved);
      }
    }
  }

  const rawBytes = files.reduce((acc, f) => acc + f.rawBytes, 0);
  const gzipBytes = files.reduce((acc, f) => acc + f.gzipBytes, 0);
  return {
    rawKB: Number((rawBytes / 1024).toFixed(2)),
    gzipKB: Number((gzipBytes / 1024).toFixed(2)),
    files,
  };
}

async function runFunctionalS1Checks(baseUrl: string): Promise<{
  homeHtml: string;
  ssrOk: boolean;
  detail200: boolean;
  detail404: boolean;
  sseOk: boolean;
}> {
  const up = await fetch(`${baseUrl}/up`);
  await up.arrayBuffer();
  if (up.status !== 200) throw new Error(`GET /up failed: ${up.status}`);

  const home = await fetch(`${baseUrl}/`);
  const homeHtml = await home.text();
  const ssrOk = home.status === 200 &&
    /<main[\s>]/i.test(homeHtml) &&
    /<header[\s>]/i.test(homeHtml) &&
    /<h1[\s>]/i.test(homeHtml) &&
    /name=["']description["']/i.test(homeHtml) &&
    homeHtml.includes('filter-input') &&
    homeHtml.includes('visible-count') &&
    homeHtml.includes('live-feed') &&
    homeHtml.includes('Chirp 1') &&
    homeHtml.includes('Chirp 50') &&
    homeHtml.includes('author1');

  const d1 = await fetch(`${baseUrl}/chirps/1`);
  const d1Text = await d1.text();
  const detail200 = d1.status === 200 && d1Text.includes('Chirp 1') && d1Text.includes('author1');

  const dMissing = await fetch(`${baseUrl}/chirps/999999`);
  await dMissing.arrayBuffer();
  const detail404 = dMissing.status === 404;

  // Verify live SSE stream + POST /publish round trip.
  const sseAbort = new AbortController();
  let sseOk = false;
  try {
    const sseRes = await fetch(`${baseUrl}/events`, { signal: sseAbort.signal });
    if (sseRes.status === 200 && sseRes.body) {
      const reader = sseRes.body.getReader();
      const dec = new TextDecoder();
      const first = await reader.read();
      const connectedChunk = first.value ? dec.decode(first.value, { stream: true }) : '';
      const marker = `s7-probe-${Date.now()}`;
      const pubRes = await fetch(`${baseUrl}/publish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: marker, author: 'bench' }),
      });
      await pubRes.arrayBuffer();
      let buf = connectedChunk;
      const deadline = performance.now() + 3000;
      while (!buf.includes(marker) && performance.now() < deadline) {
        const next = await reader.read();
        if (next.done) break;
        if (next.value) buf += dec.decode(next.value, { stream: true });
      }
      sseOk = pubRes.status === 200 && buf.includes(marker);
      await reader.cancel().catch(() => {});
    }
  } finally {
    sseAbort.abort();
  }

  return { homeHtml, ssrOk, detail200, detail404, sseOk };
}

async function measureStreamingTtfc(
  baseUrl: string,
  trials: number,
  delayMs = 150,
): Promise<StreamSummary> {
  const ttfcSamples: number[] = [];
  const completeSamples: number[] = [];
  let allShellBeforeDeferred = true;

  for (let i = 0; i < trials; i++) {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}/stream?delayMs=${delayMs}`);
    if (res.status !== 200 || !res.body) {
      throw new Error(`GET /stream returned ${res.status}`);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let html = '';
    let ttfcMs = -1;
    let deferredAtMs = -1;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        html += dec.decode(value, { stream: true });
        const now = performance.now() - t0;
        if (
          ttfcMs < 0 &&
          (html.includes('data-testid="stream-shell"') ||
            html.includes("data-testid='stream-shell'") ||
            html.includes('<h1'))
        ) {
          ttfcMs = now;
        }
        if (
          deferredAtMs < 0 &&
          (html.includes('data-testid="deferred-activity"') ||
            html.includes("data-testid='deferred-activity'"))
        ) {
          deferredAtMs = now;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const completeMs = performance.now() - t0;
    const gapMs = deferredAtMs >= 0 && ttfcMs >= 0 ? deferredAtMs - ttfcMs : completeMs - ttfcMs;
    const ordered = html.includes('stream-shell') && html.includes('deferred-activity') &&
      ttfcMs >= 0 && gapMs >= Math.max(30, delayMs * 0.4);
    if (!ordered) allShellBeforeDeferred = false;
    ttfcSamples.push(Number(Math.max(0, ttfcMs).toFixed(2)));
    completeSamples.push(Number(completeMs.toFixed(2)));
  }

  return {
    trials,
    ttfcMedianMs: median(ttfcSamples),
    ttfcP95Ms: percentile(ttfcSamples, 95),
    completeMedianMs: median(completeSamples),
    allShellBeforeDeferred,
  };
}

async function runAutocannon(
  url: string,
  connections: number,
  durationSec: number,
): Promise<AutocannonRun> {
  const res = await mustCmd(
    [
      Deno.execPath(),
      'run',
      '--no-lock',
      '-A',
      AUTOCANNON_SPEC,
      '--json',
      '-c',
      String(connections),
      '-d',
      String(durationSec),
      '--warmup',
      '[',
      '-c',
      '4',
      '-d',
      '2',
      ']',
      url,
    ],
    { cwd: REPO_ROOT },
  );
  // Autocannon emits one JSON blob for warmup (if any) and the final JSON object for the main run.
  const lines = res.stdout.trim().split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{'));
  const raw = lines.at(-1) ?? res.stdout.trim();
  const parsed = JSON.parse(raw) as {
    requests?: { average?: number; total?: number };
    latency?: { p50?: number; p99?: number };
    errors?: number;
    non2xx?: number;
  };
  return {
    rps: Number((parsed.requests?.average ?? 0).toFixed(2)),
    p50Ms: Number((parsed.latency?.p50 ?? 0).toFixed(2)),
    p99Ms: Number((parsed.latency?.p99 ?? 0).toFixed(2)),
    errors: parsed.errors ?? 0,
    non2xx: parsed.non2xx ?? 0,
    requestsTotal: parsed.requests?.total ?? 0,
  };
}

async function startLocalServer(
  appDir: string,
  preset: 'deno-server' | 'node-server' | 'bun',
  port: number,
  passes: 1 | 2,
): Promise<{ child: Deno.ChildProcess; baseUrl: string }> {
  const entry = join(appDir, '.output/server/index.mjs');
  const cmd = preset === 'deno-server'
    ? [Deno.execPath(), 'run', '-A', '--cached-only', '--unstable-no-legacy-abort', entry]
    : preset === 'bun'
    ? ['bun', 'run', entry]
    : ['node', entry];
  const child = new Deno.Command(cmd[0]!, {
    args: cmd.slice(1),
    cwd: appDir,
    env: {
      ...Deno.env.toObject(),
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      NETSCRIPT_FRESH_SSR_PASSES: String(passes),
    },
    stdout: 'null',
    stderr: 'piped',
  }).spawn();
  let stderrTail = '';
  const stderrDrain = (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of child.stderr) {
        stderrTail += decoder.decode(chunk, { stream: true });
        if (stderrTail.length > 16_384) stderrTail = stderrTail.slice(-16_384);
      }
      stderrTail += decoder.decode();
    } catch {
      // ignore stream abort on shutdown
    }
  })();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHttp200(`${baseUrl}/up`, 20_000);
  } catch (error) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    await stderrDrain.catch(() => {});
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\nSTDERR:\n${stderrTail}`,
    );
  }
  return { child, baseUrl };
}

async function stopLocalServer(child: Deno.ChildProcess): Promise<void> {
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
  const exited = await Promise.race([
    child.status.then(() => true),
    sleep(3000).then(() => false),
  ]);
  if (!exited) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    await child.status.catch(() => {});
  }
}

async function runPassBenchmarkLocal(opts: {
  appDir: string;
  preset: 'deno-server' | 'node-server' | 'bun';
  port: number;
  passes: 1 | 2;
  ssrRuns: number;
  connections: number;
  durationSec: number;
}): Promise<PassBenchmark> {
  const { child, baseUrl } = await startLocalServer(
    opts.appDir,
    opts.preset,
    opts.port,
    opts.passes,
  );
  try {
    await sleep(300);
    const idleMemoryMiB = await readLocalRssMiB(child.pid);
    const sampler = startMemorySampler(() => readLocalRssMiB(child.pid), 200);
    const runs: AutocannonRun[] = [];
    for (let i = 0; i < opts.ssrRuns; i++) {
      runs.push(await runAutocannon(`${baseUrl}/`, opts.connections, opts.durationSec));
    }
    const mem = await sampler.stop();
    return {
      passes: opts.passes,
      runs,
      medianRps: median(runs.map((r) => r.rps)),
      medianP50Ms: median(runs.map((r) => r.p50Ms)),
      medianP99Ms: median(runs.map((r) => r.p99Ms)),
      peakMemoryMiB: mem.peakMiB,
      idleMemoryMiB,
      memorySamples: mem.samples,
      totalErrors: runs.reduce((acc, r) => acc + r.errors + r.non2xx, 0),
    };
  } finally {
    await stopLocalServer(child);
  }
}

function extractHostFromDockerHost(dockerHost: string): string {
  const m = dockerHost.match(/^tcp:\/\/([^:/]+)/i);
  return m ? m[1]! : '127.0.0.1';
}

async function buildRuntimeDockerImage(opts: {
  appDir: string;
  preset: 'deno-server' | 'node-server' | 'bun';
  imageTag: string;
  dockerEnv: Record<string, string>;
}): Promise<{ imageSizeMB: number }> {
  const dockerfile = opts.preset === 'deno-server'
    ? `FROM denoland/deno:2.9.8
WORKDIR /app
ENV DENO_DIR=/deno-dir DENO_NO_PROMPT=1 NODE_ENV=production PORT=8000 HOST=0.0.0.0
COPY .output /app/.output
RUN deno cache /app/.output/server/index.mjs
EXPOSE 8000
ENTRYPOINT ["sh", "-c", "ulimit -n \\"$(ulimit -Hn)\\" 2>/dev/null || true; exec deno run -A --cached-only --unstable-no-legacy-abort /app/.output/server/index.mjs", "--"]
`
    : opts.preset === 'bun'
    ? `FROM oven/bun:canary
WORKDIR /app
ENV NODE_ENV=production PORT=8000 HOST=0.0.0.0
COPY .output /app/.output
EXPOSE 8000
ENTRYPOINT ["sh", "-c", "ulimit -n \\"$(ulimit -Hn)\\" 2>/dev/null || true; exec bun run /app/.output/server/index.mjs", "--"]
`
    : `FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8000 HOST=0.0.0.0
COPY .output /app/.output
EXPOSE 8000
ENTRYPOINT ["sh", "-c", "ulimit -n \\"$(ulimit -Hn)\\" 2>/dev/null || true; exec node /app/.output/server/index.mjs", "--"]
`;
  const dfPath = join(opts.appDir, 'Dockerfile.s7-runtime');
  await Deno.writeTextFile(join(opts.appDir, '.dockerignore'), '*\n!.output\n!.output/**\n');
  await Deno.writeTextFile(dfPath, dockerfile);
  await mustCmd(
    ['docker', 'build', '-f', dfPath, '-t', opts.imageTag, opts.appDir],
    { env: opts.dockerEnv },
  );
  const sz = await mustCmd(
    ['docker', 'image', 'inspect', opts.imageTag, '--format', '{{.Size}}'],
    { env: opts.dockerEnv },
  );
  const bytes = Number.parseInt(sz.stdout.trim(), 10);
  return { imageSizeMB: Number((bytes / 1_000_000).toFixed(2)) };
}

async function measureDindCleanBuilds(opts: {
  appDir: string;
  preset: 'deno-server' | 'node-server' | 'bun';
  runs: number;
}): Promise<
  { trialsMs: number[]; medianMs: number; viteOnlyTrialsMs: number[]; viteOnlyMedianMs: number }
> {
  const trialsMs: number[] = [];
  const viteOnlyTrialsMs: number[] = [];
  const buildEnv = {
    ...Deno.env.toObject(),
    DENO_NO_PROMPT: '1',
    NITRO_PRESET: opts.preset,
  };
  for (let i = 0; i < opts.runs; i++) {
    await cleanBuildOutput(opts.appDir);
    const t0 = performance.now();
    await mustCmd(['taskset', '-c', '2', Deno.execPath(), 'task', 'build'], {
      cwd: opts.appDir,
      env: buildEnv,
    });
    trialsMs.push(Number((performance.now() - t0).toFixed(2)));
  }
  for (let i = 0; i < opts.runs; i++) {
    await cleanBuildOutput(opts.appDir);
    const t0 = performance.now();
    await mustCmd(
      [
        'taskset',
        '-c',
        '2',
        Deno.execPath(),
        'run',
        '--frozen',
        '-A',
        'vite',
        'build',
        '--configLoader',
        'native',
      ],
      { cwd: opts.appDir, env: buildEnv },
    );
    viteOnlyTrialsMs.push(Number((performance.now() - t0).toFixed(2)));
  }
  return {
    trialsMs,
    medianMs: median(trialsMs),
    viteOnlyTrialsMs,
    viteOnlyMedianMs: median(viteOnlyTrialsMs),
  };
}

async function measureDindColdStart(opts: {
  imageTag: string;
  netName: string;
  dindHost: string;
  trials: number;
  dockerEnv: Record<string, string>;
}): Promise<{ rawMs: number[]; minMs: number; p50Ms: number; p95Ms: number; maxMs: number }> {
  const rawMs: number[] = [];
  for (let i = 0; i < opts.trials; i++) {
    const cname = `s7-cs-${crypto.randomUUID().slice(0, 8)}`;
    try {
      const t0 = performance.now();
      await mustCmd(
        [
          'docker',
          'run',
          '-d',
          '--name',
          cname,
          '--network',
          opts.netName,
          '--cpus=1.0',
          '--cpuset-cpus=2',
          '--memory=4g',
          '--memory-swap=4g',
          '--ulimit',
          'nofile=65536:65536',
          '-p',
          '0:8000',
          '-e',
          'NETSCRIPT_FRESH_SSR_PASSES=1',
          opts.imageTag,
        ],
        { env: opts.dockerEnv },
      );
      const portRes = await mustCmd(['docker', 'port', cname, '8000/tcp'], { env: opts.dockerEnv });
      const port = portRes.stdout.trim().split('\n')[0]!.split(':').at(-1)!;
      await waitForHttp200(`http://${opts.dindHost}:${port}/up`, 20_000);
      rawMs.push(Number((performance.now() - t0).toFixed(2)));
    } finally {
      await runCmd(['docker', 'rm', '-f', cname], { env: opts.dockerEnv });
    }
  }
  return {
    rawMs,
    minMs: Math.min(...rawMs),
    p50Ms: median(rawMs),
    p95Ms: percentile(rawMs, 95),
    maxMs: Math.max(...rawMs),
  };
}

async function runDindContainerBench(opts: {
  imageTag: string;
  netName: string;
  dindHost: string;
  passes: 1 | 2;
  ssrRuns: number;
  connections: number;
  durationSec: number;
  ttfcRuns: number;
  runFunctionalAndStream: boolean;
  runLighthouse: boolean;
  lighthouseRuns: number;
  outDir: string;
  dockerEnv: Record<string, string>;
}): Promise<{
  passBench: PassBenchmark;
  functional?: Awaited<ReturnType<typeof runFunctionalS1Checks>>;
  stream?: StreamSummary;
  lighthouse?: Record<string, unknown>;
}> {
  const cname = `s7-app-p${opts.passes}-${crypto.randomUUID().slice(0, 8)}`;
  await mustCmd(
    [
      'docker',
      'run',
      '-d',
      '--name',
      cname,
      '--network',
      opts.netName,
      '--network-alias',
      's1-app',
      '--cpus=1.0',
      '--cpuset-cpus=2',
      '--memory=4g',
      '--memory-swap=4g',
      '--ulimit',
      'nofile=65536:65536',
      '-p',
      '0:8000',
      '-e',
      `NETSCRIPT_FRESH_SSR_PASSES=${opts.passes}`,
      opts.imageTag,
    ],
    { env: opts.dockerEnv },
  );
  try {
    const portRes = await mustCmd(['docker', 'port', cname, '8000/tcp'], { env: opts.dockerEnv });
    const port = portRes.stdout.trim().split('\n')[0]!.split(':').at(-1)!;
    const baseUrl = `http://${opts.dindHost}:${port}`;
    await waitForHttp200(`${baseUrl}/up`, 20_000);
    await sleep(300);
    const idleMemoryMiB = await readDockerMemMiB(cname, opts.dockerEnv);

    let functional: Awaited<ReturnType<typeof runFunctionalS1Checks>> | undefined;
    let stream: StreamSummary | undefined;
    if (opts.runFunctionalAndStream) {
      functional = await runFunctionalS1Checks(baseUrl);
      stream = await measureStreamingTtfc(baseUrl, opts.ttfcRuns, 150);
    }

    // Pre-warm V8 TurboFan JIT on the container before timed runs so Run 1 is not cold-JIT skewed.
    await runAutocannon(`${baseUrl}/`, Math.min(8, opts.connections), 5);

    const sampler = startMemorySampler(() => readDockerMemMiB(cname, opts.dockerEnv), 200);
    const runs: AutocannonRun[] = [];
    for (let i = 0; i < opts.ssrRuns; i++) {
      runs.push(await runAutocannon(`${baseUrl}/`, opts.connections, opts.durationSec));
    }
    const mem = await sampler.stop();

    let lighthouse: Record<string, unknown> | undefined;
    if (opts.runLighthouse) {
      const lhName = `s7-lh-${crypto.randomUUID().slice(0, 8)}`;
      const lhOut = join(opts.outDir, 'lighthouse');
      await Deno.mkdir(lhOut, { recursive: true });
      try {
        await mustCmd(
          [
            'docker',
            'run',
            '--name',
            lhName,
            '--network',
            opts.netName,
            '--cpus=2.0',
            '--cpuset-cpus=3,11',
            '--memory=2g',
            '--memory-swap=2g',
            '--shm-size=1g',
            LIGHTHOUSE_IMAGE,
            '/app/run-audit.mjs',
            '--url',
            'http://s1-app:8000',
            '--runs',
            String(opts.lighthouseRuns),
            '--sse-trials',
            '10',
            '--out',
            '/out/audit.json',
            '--screenshot-dir',
            '/out/screenshots',
          ],
          { env: opts.dockerEnv },
        );
        await mustCmd(['docker', 'cp', `${lhName}:/out/.`, lhOut], { env: opts.dockerEnv });
        lighthouse = JSON.parse(await Deno.readTextFile(join(lhOut, 'audit.json')));
      } finally {
        await runCmd(['docker', 'rm', '-f', lhName], { env: opts.dockerEnv });
      }
    }

    return {
      passBench: {
        passes: opts.passes,
        runs,
        medianRps: median(runs.map((r) => r.rps)),
        medianP50Ms: median(runs.map((r) => r.p50Ms)),
        medianP99Ms: median(runs.map((r) => r.p99Ms)),
        peakMemoryMiB: mem.peakMiB,
        idleMemoryMiB,
        memorySamples: mem.samples,
        totalErrors: runs.reduce((acc, r) => acc + r.errors + r.non2xx, 0),
      },
      functional,
      stream,
      lighthouse,
    };
  } finally {
    await runCmd(['docker', 'rm', '-f', cname], { env: opts.dockerEnv });
  }
}

async function main() {
  const { values: args } = parseArgs({
    args: Deno.args,
    options: {
      preset: { type: 'string', default: 'deno-server' },
      port: { type: 'string', default: '18080' },
      'docker-host': { type: 'string' },
      'build-runs': { type: 'string', default: '5' },
      'ssr-runs': { type: 'string', default: '3' },
      'ssr-connections': { type: 'string', default: '16' },
      'ssr-duration': { type: 'string', default: '10' },
      'ttfc-runs': { type: 'string', default: '20' },
      'lighthouse-runs': { type: 'string', default: '5' },
      'cold-start-trials': { type: 'string', default: '5' },
      out: { type: 'string' },
      'ab-single-pass': { type: 'boolean', default: false },
      dind: { type: 'boolean', default: false },
      'skip-lighthouse': { type: 'boolean', default: false },
      'keep-workspace': { type: 'boolean', default: false },
      'no-fail-on-threshold': { type: 'boolean', default: false },
    },
    strict: true,
  });

  const preset = args.preset === 'node-server'
    ? 'node-server'
    : args.preset === 'bun'
    ? 'bun'
    : 'deno-server';
  const port = Number.parseInt(args.port ?? '18080', 10);
  const buildRuns = Number.parseInt(args['build-runs'] ?? '5', 10);
  const ssrRuns = Number.parseInt(args['ssr-runs'] ?? '3', 10);
  const connections = Number.parseInt(args['ssr-connections'] ?? '16', 10);
  const durationSec = Number.parseInt(args['ssr-duration'] ?? '10', 10);
  const ttfcRuns = Number.parseInt(args['ttfc-runs'] ?? '20', 10);
  const lighthouseRuns = Number.parseInt(args['lighthouse-runs'] ?? '5', 10);
  const coldStartTrials = Number.parseInt(args['cold-start-trials'] ?? '5', 10);
  const abSinglePass = Boolean(args['ab-single-pass']);
  const dind = Boolean(args.dind);
  const skipLighthouse = Boolean(args['skip-lighthouse']) || !dind;

  const tmpBase = join(REPO_ROOT, '.llm/tmp');
  await Deno.mkdir(tmpBase, { recursive: true });
  const runDir = await Deno.makeTempDir({ dir: tmpBase, prefix: 'fresh3-s7-' });

  try {
    const { appDir } = await scaffoldS1Workspace(runDir);
    let cleanBuild: {
      trialsMs: number[];
      medianMs: number;
      viteOnlyTrialsMs?: number[];
      viteOnlyMedianMs?: number;
    };
    let functional: Awaited<ReturnType<typeof runFunctionalS1Checks>>;
    let stream: StreamSummary;
    let pass1: PassBenchmark;
    let pass2: PassBenchmark | undefined;
    let lighthouse: Record<string, unknown> | undefined;
    let coldStart: Awaited<ReturnType<typeof measureDindColdStart>> | undefined;
    let imageSizeMB: number | undefined;
    let assets: AssetMeasurement;

    if (dind) {
      const envDockerHost = Deno.env.get('DOCKER_HOST');
      const dockerHost = args['docker-host'] ??
        (envDockerHost && !envDockerHost.includes('netscript-dind')
          ? envDockerHost
          : 'tcp://framework-bench-dind:2375');
      const dockerEnv = { ...Deno.env.toObject(), DOCKER_HOST: dockerHost };
      const dindHost = extractHostFromDockerHost(dockerHost);
      const imageTag = `s7-fresh3-${preset}-${crypto.randomUUID().slice(0, 8)}:latest`;
      const netName = `s7-net-${crypto.randomUUID().slice(0, 8)}`;

      cleanBuild = await measureDindCleanBuilds({
        appDir,
        preset,
        runs: buildRuns,
      });

      const img = await buildRuntimeDockerImage({ appDir, preset, imageTag, dockerEnv });
      imageSizeMB = img.imageSizeMB;
      await mustCmd(['docker', 'network', 'create', netName], { env: dockerEnv });
      try {
        coldStart = await measureDindColdStart({
          imageTag,
          netName,
          dindHost,
          trials: coldStartTrials,
          dockerEnv,
        });
        const one = await runDindContainerBench({
          imageTag,
          netName,
          dindHost,
          passes: 1,
          ssrRuns,
          connections,
          durationSec,
          ttfcRuns,
          runFunctionalAndStream: true,
          runLighthouse: !skipLighthouse,
          lighthouseRuns,
          outDir: runDir,
          dockerEnv,
        });
        pass1 = one.passBench;
        functional = one.functional!;
        stream = one.stream!;
        lighthouse = one.lighthouse;
        assets = await measureHomeJsPayload(appDir, functional.homeHtml);

        if (abSinglePass) {
          const two = await runDindContainerBench({
            imageTag,
            netName,
            dindHost,
            passes: 2,
            ssrRuns,
            connections,
            durationSec,
            ttfcRuns: 0,
            runFunctionalAndStream: false,
            runLighthouse: false,
            lighthouseRuns: 0,
            outDir: runDir,
            dockerEnv,
          });
          pass2 = two.passBench;
        }
      } finally {
        await runCmd(['docker', 'network', 'rm', netName], { env: dockerEnv });
        await runCmd(['docker', 'rmi', '-f', imageTag], { env: dockerEnv });
      }
    } else {
      cleanBuild = await measureCleanBuilds(appDir, preset, buildRuns);
      const { child, baseUrl } = await startLocalServer(appDir, preset, port, 1);
      try {
        functional = await runFunctionalS1Checks(baseUrl);
        stream = await measureStreamingTtfc(baseUrl, ttfcRuns, 150);
        assets = await measureHomeJsPayload(appDir, functional.homeHtml);
      } finally {
        await stopLocalServer(child);
      }
      pass1 = await runPassBenchmarkLocal({
        appDir,
        preset,
        port,
        passes: 1,
        ssrRuns,
        connections,
        durationSec,
      });
      if (abSinglePass) {
        pass2 = await runPassBenchmarkLocal({
          appDir,
          preset,
          port,
          passes: 2,
          ssrRuns,
          connections,
          durationSec,
        });
      }
    }

    const lhSummary = lighthouse
      ? ((lighthouse as {
        lighthouse?: {
          cold?: { performance?: number };
          warm?: { performance?: number };
        };
      }).lighthouse)
      : undefined;
    const coldLhPerf = lhSummary?.cold?.performance !== undefined
      ? Number(lhSummary.cold.performance)
      : undefined;
    const warmLhPerf = lhSummary?.warm?.performance !== undefined
      ? Number(lhSummary.warm.performance)
      : undefined;
    const playwrightAudit = lighthouse
      ? (lighthouse as {
        playwright?: {
          clientJsGzipKB?: number;
          domCheck?: { filterPassed?: boolean };
          hydrationMs?: number;
          liveSse?: { eventsConnected?: boolean; p50Ms?: number; p99Ms?: number };
        };
      }).playwright
      : undefined;
    const browserClientJsGzipKB = playwrightAudit?.clientJsGzipKB !== undefined
      ? Number(playwrightAudit.clientJsGzipKB)
      : undefined;
    const browserFilterPassed = playwrightAudit?.domCheck?.filterPassed ?? true;
    const effectiveJsGzipKB = browserClientJsGzipKB && browserClientJsGzipKB > 0
      ? browserClientJsGzipKB
      : assets.gzipKB;

    const abRatio = pass2 && pass2.medianRps > 0
      ? Number((pass1.medianRps / pass2.medianRps).toFixed(3))
      : undefined;
    const abMemoryLower = pass2 ? pass1.peakMemoryMiB < pass2.peakMemoryMiB : undefined;

    const checks = {
      functionalPassed: functional.ssrOk && functional.detail200 && functional.detail404 &&
        functional.sseOk && stream.allShellBeforeDeferred && pass1.totalErrors === 0 &&
        browserFilterPassed,
      cleanBuildPassed: cleanBuild.medianMs <= S7_BINDING_THRESHOLDS.cleanBuildMsMax,
      ssrRpsPassed: pass1.medianRps >= S7_BINDING_THRESHOLDS.ssrRpsMin,
      ttfcPassed: stream.ttfcMedianMs <= S7_BINDING_THRESHOLDS.ttfcMsMax,
      clientJsGzipPassed: effectiveJsGzipKB <= S7_BINDING_THRESHOLDS.clientJsGzipKBMax,
      peakMemoryPassed: pass1.peakMemoryMiB <= S7_BINDING_THRESHOLDS.peakMemoryMiBMax,
      coldLighthousePassed: coldLhPerf === undefined
        ? null
        : coldLhPerf >= S7_BINDING_THRESHOLDS.coldLighthousePerfMin,
      abSpeedupPassed: abRatio === undefined
        ? null
        : abRatio >= S7_BINDING_THRESHOLDS.abSpeedupRatioMin,
      abMemoryPassed: abMemoryLower === undefined ? null : abMemoryLower,
    };

    const report = {
      schemaVersion: 1,
      mode: dind ? 'dind' : 'local',
      preset,
      thresholds: S7_BINDING_THRESHOLDS,
      cleanBuild,
      functional: {
        ssrOk: functional.ssrOk,
        detail200: functional.detail200,
        detail404: functional.detail404,
        sseOk: functional.sseOk,
      },
      stream,
      assets,
      effectiveJsGzipKB,
      pass1,
      ...(pass2
        ? {
          pass2,
          abComparison: {
            ratio: abRatio,
            memoryDeltaMiB: Number((pass1.peakMemoryMiB - pass2.peakMemoryMiB).toFixed(2)),
            speedupPassed: checks.abSpeedupPassed,
            memoryPassed: checks.abMemoryPassed,
          },
        }
        : {}),
      ...(coldStart ? { coldStart } : {}),
      ...(imageSizeMB !== undefined ? { imageSizeMB } : {}),
      ...(lighthouse ? { lighthouse, coldLhPerf, warmLhPerf } : {}),
      checks,
    };

    const json = JSON.stringify(report, null, 2);
    if (args.out) {
      await Deno.writeTextFile(args.out, json + '\n');
    }
    console.log(json);

    const allBindingPassed = checks.functionalPassed &&
      checks.cleanBuildPassed &&
      checks.ssrRpsPassed &&
      checks.ttfcPassed &&
      checks.clientJsGzipPassed &&
      checks.peakMemoryPassed &&
      (checks.coldLighthousePassed ?? true) &&
      (checks.abSpeedupPassed ?? true) &&
      (checks.abMemoryPassed ?? true);

    if (!allBindingPassed && !args['no-fail-on-threshold']) {
      return 1;
    }
    return 0;
  } finally {
    if (!args['keep-workspace']) {
      await Deno.remove(runDir, { recursive: true }).catch(() => {});
    }
  }
}

if (import.meta.main) {
  const exitCode = await main();
  if (exitCode !== 0) Deno.exit(exitCode);
}
