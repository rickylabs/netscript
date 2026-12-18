/**
 * Verified two-series benchmark dataset for `/comparisons/benchmarks/`.
 *
 * Shows two NetScript series:
 * - **NetScript 0.0.12** (Latest Stable, measured on `0.0.12-canary.7`, Deno 2.9.8 + Prisma 7)
 * - **NetScript Next** (upcoming 0.1.0, Drizzle 1.0 + Hono 5 + oRPC v2 + Fresh 3 + Bun 1.5 AOT `--trim`)
 *
 * Receipts:
 * - PG18 Matrix: `marketing-20261218` (24/24 trials, 2 randomized blocks × 64 connections, 0 failed)
 * - Cold Start: `cold-marketing-20261218` (60/60 trials, n=15 per cell, 1 vCPU)
 * - Production Scenarios: `pg18-features` (1 vCPU PostgreSQL 18 + Redis 7, NetScript 0.0.11 baseline)
 * - Fresh 3 Multi-Runtime: `2026-12-18-fresh3-multi-runtime-spike` (1 vCPU DinD, 5 passing 6/6 targets)
 * - Fresh 3 Real Browser: `2026-12-17-fresh3-s7` (`deno-server-dind-next-converged.json`, Chromium 156)
 * - Implementations Matrix: `pg18-matrix` `xb.json` `batteries` manifests for the 11 framework families shown (NetScript + 10 peer families covering all 11 ORM peer apps)
 */

export type SeriesKind = 'next' | 'stable' | 'peer';
export type CpuBudget = 1 | 2 | 4;
export type WorkloadMode = 'batteries' | 'raw';

export interface Pg18RankRow {
  readonly id: string;
  readonly label: string;
  readonly rps: number;
  readonly p99Ms: number;
  readonly kind: SeriesKind;
  readonly infraLimited?: boolean;
}

export interface HeroKpi {
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly highlight: string;
  readonly detail: string;
  readonly accent?: boolean;
}

export interface ScalingSeries {
  readonly id: string;
  readonly label: string;
  readonly kind: 'next' | 'stable' | 'spring' | 'peer' | 'subtle';
  readonly values: readonly [number, number, number];
}

export interface StampedeRow {
  readonly stack: string;
  readonly loads: string;
  readonly p99Ms: string;
  readonly cpuMs: string;
  readonly highlight?: boolean;
}

export interface WebhookRow {
  readonly stack: string;
  readonly rps: string;
  readonly p99Ms: string;
  readonly recoveryMs: string;
  readonly highlight?: boolean;
}

export interface FreshRuntimeRow {
  readonly target: string;
  readonly rps: number;
  readonly p99Ms: number;
  readonly ramMiB: string;
  readonly imageMB: string;
  readonly kind: SeriesKind;
}

export interface BrowserMetricRow {
  readonly metric: string;
  readonly value: string;
  readonly accent?: boolean;
}

export type FeatureOrigin = 'framework' | 'package' | 'custom';

export interface ImplementationRow {
  readonly name: string;
  readonly highlight?: boolean;
  readonly features: readonly [
    FeatureOrigin,
    FeatureOrigin,
    FeatureOrigin,
    FeatureOrigin,
    FeatureOrigin,
    FeatureOrigin,
  ];
}

export interface DumbbellRow {
  readonly label: string;
  readonly nextValue: number;
  readonly stableValue: number;
  readonly nextDisplay: string;
  readonly stableDisplay: string;
  readonly delta: string;
}

export const BENCHMARK_PROVENANCE = {
  matrixRun: 'marketing-20261218',
  coldRun: 'cold-marketing-20261218',
  environment: 'pinned 1 / 2 / 4 vCPU Docker containers',
  repoUrl: 'https://github.com/rickylabs/laravel-framework-benchmarking-2026',
} as const;

export const HERO_KPIS: readonly HeroKpi[] = [
  {
    label: 'Database routes · 4 vCPU',
    value: '15,218',
    unit: 'req/s',
    highlight: 'NetScript Next · p99 10.4 ms (infra-limited*)',
    detail: '0.0.12: 6,554 req/s · p99 29.4 ms',
    accent: true,
  },
  {
    label: 'Full application · 4 vCPU',
    value: '5,934',
    unit: 'req/s',
    highlight: '2.2× NestJS & Express · p99 38.1 ms',
    detail: '0.0.12: 1,960 req/s · p99 114.2 ms',
    accent: true,
  },
  {
    label: 'Cold start & RAM · 1 vCPU',
    value: '130',
    unit: 'ms',
    highlight: '7 MiB idle · 29 MiB peak (raw)',
    detail: 'Full app: 137 ms · 14 / 51 MiB',
  },
  {
    label: 'Fresh 3 SSR & browser · 1 vCPU',
    value: '1,069',
    unit: 'req/s',
    highlight: '99/100 Lighthouse · 28.14 KB gzip JS',
    detail: '4.0 MiB idle · 153 MB AOT (142 MB pruned)',
  },
];

export const PG18_RANKINGS: Record<WorkloadMode, Record<CpuBudget, readonly Pg18RankRow[]>> = {
  batteries: {
    1: [
      { id: 'go-gin-gorm', label: 'Gin 1.12 + GORM', rps: 4406, p99Ms: 29.8, kind: 'peer' },
      { id: 'dotnet-minimal', label: 'ASP.NET Core 10', rps: 2639, p99Ms: 42.6, kind: 'peer' },
      { id: 'netscript-next', label: 'NetScript Next', rps: 2264, p99Ms: 66.2, kind: 'next' },
      { id: 'spring', label: 'Spring Boot 4.2', rps: 1930, p99Ms: 74.7, kind: 'peer' },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 1447,
        p99Ms: 108.9,
        kind: 'peer',
      },
      { id: 'nestjs', label: 'NestJS 12', rps: 1307, p99Ms: 124.7, kind: 'peer' },
      { id: 'netscript-012', label: 'NetScript 0.0.12', rps: 957, p99Ms: 165.4, kind: 'stable' },
      { id: 'nextjs', label: 'Next.js 16', rps: 652, p99Ms: 233.3, kind: 'peer' },
      { id: 'rails', label: 'Rails 8.1', rps: 437, p99Ms: 266.8, kind: 'peer' },
      { id: 'fastapi', label: 'FastAPI 0.168', rps: 383, p99Ms: 410.1, kind: 'peer' },
      { id: 'laravel-octane', label: 'Laravel 13 Octane', rps: 334, p99Ms: 305.9, kind: 'peer' },
      { id: 'django-drf', label: 'Django REST 3.18', rps: 326, p99Ms: 408.6, kind: 'peer' },
      { id: 'laravel-fpm', label: 'Laravel 13 PHP-FPM', rps: 81, p99Ms: 956.4, kind: 'peer' },
    ],
    2: [
      { id: 'go-gin-gorm', label: 'Gin 1.12 + GORM', rps: 7777, p99Ms: 25.2, kind: 'peer' },
      { id: 'dotnet-minimal', label: 'ASP.NET Core 10', rps: 5298, p99Ms: 26.2, kind: 'peer' },
      { id: 'netscript-next', label: 'NetScript Next', rps: 4616, p99Ms: 36.4, kind: 'next' },
      { id: 'spring', label: 'Spring Boot 4.2', rps: 3613, p99Ms: 54.4, kind: 'peer' },
      { id: 'express-prisma', label: 'Express 5 + Prisma 7', rps: 2395, p99Ms: 75.5, kind: 'peer' },
      { id: 'nestjs', label: 'NestJS 12', rps: 2255, p99Ms: 90.5, kind: 'peer' },
      { id: 'netscript-012', label: 'NetScript 0.0.12', rps: 2149, p99Ms: 89.3, kind: 'stable' },
      { id: 'nextjs', label: 'Next.js 16', rps: 1138, p99Ms: 152.6, kind: 'peer' },
      { id: 'rails', label: 'Rails 8.1', rps: 1047, p99Ms: 215.2, kind: 'peer' },
      { id: 'fastapi', label: 'FastAPI 0.168', rps: 732, p99Ms: 319.7, kind: 'peer' },
      { id: 'laravel-octane', label: 'Laravel 13 Octane', rps: 644, p99Ms: 163.3, kind: 'peer' },
      { id: 'django-drf', label: 'Django REST 3.18', rps: 639, p99Ms: 420.9, kind: 'peer' },
      { id: 'laravel-fpm', label: 'Laravel 13 PHP-FPM', rps: 176, p99Ms: 464.1, kind: 'peer' },
    ],
    4: [
      { id: 'go-gin-gorm', label: 'Gin 1.12 + GORM', rps: 11687, p99Ms: 16.3, kind: 'peer' },
      { id: 'dotnet-minimal', label: 'ASP.NET Core 10', rps: 8086, p99Ms: 19.9, kind: 'peer' },
      { id: 'spring', label: 'Spring Boot 4.2', rps: 6205, p99Ms: 29.7, kind: 'peer' },
      { id: 'netscript-next', label: 'NetScript Next', rps: 5934, p99Ms: 38.1, kind: 'next' },
      { id: 'nestjs', label: 'NestJS 12', rps: 2676, p99Ms: 78.4, kind: 'peer' },
      { id: 'express-prisma', label: 'Express 5 + Prisma 7', rps: 2666, p99Ms: 75.5, kind: 'peer' },
      { id: 'netscript-012', label: 'NetScript 0.0.12', rps: 1960, p99Ms: 114.2, kind: 'stable' },
      { id: 'rails', label: 'Rails 8.1', rps: 1587, p99Ms: 133.0, kind: 'peer' },
      { id: 'nextjs', label: 'Next.js 16', rps: 1432, p99Ms: 129.3, kind: 'peer' },
      { id: 'laravel-octane', label: 'Laravel 13 Octane', rps: 1032, p99Ms: 104.7, kind: 'peer' },
      { id: 'fastapi', label: 'FastAPI 0.168', rps: 1030, p99Ms: 201.3, kind: 'peer' },
      { id: 'django-drf', label: 'Django REST 3.18', rps: 967, p99Ms: 178.7, kind: 'peer' },
      { id: 'laravel-fpm', label: 'Laravel 13 PHP-FPM', rps: 263, p99Ms: 321.5, kind: 'peer' },
    ],
  },
  raw: {
    1: [
      { id: 'go-gin-gorm', label: 'Gin 1.12 + GORM', rps: 7369, p99Ms: 22.9, kind: 'peer' },
      { id: 'dotnet-minimal', label: 'ASP.NET Core 10', rps: 6104, p99Ms: 20.0, kind: 'peer' },
      { id: 'netscript-next', label: 'NetScript Next', rps: 6050, p99Ms: 18.4, kind: 'next' },
      { id: 'spring', label: 'Spring Boot 4.2', rps: 4298, p99Ms: 95.5, kind: 'peer' },
      { id: 'netscript-012', label: 'NetScript 0.0.12', rps: 3107, p99Ms: 61.0, kind: 'stable' },
      { id: 'express-prisma', label: 'Express 5 + Prisma 7', rps: 2938, p99Ms: 56.5, kind: 'peer' },
      { id: 'nestjs', label: 'NestJS 12', rps: 2489, p99Ms: 70.5, kind: 'peer' },
      { id: 'nextjs', label: 'Next.js 16', rps: 1320, p99Ms: 139.7, kind: 'peer' },
      { id: 'rails', label: 'Rails 8.1', rps: 1250, p99Ms: 85.1, kind: 'peer' },
      { id: 'fastapi', label: 'FastAPI 0.168', rps: 768, p99Ms: 605.2, kind: 'peer' },
      { id: 'django-drf', label: 'Django REST 3.18', rps: 468, p99Ms: 195.8, kind: 'peer' },
      { id: 'laravel-octane', label: 'Laravel 13 Octane', rps: 358, p99Ms: 261.1, kind: 'peer' },
      { id: 'laravel-fpm', label: 'Laravel 13 PHP-FPM', rps: 123, p99Ms: 645.1, kind: 'peer' },
    ],
    2: [
      { id: 'dotnet-minimal', label: 'ASP.NET Core 10', rps: 11621, p99Ms: 11.6, kind: 'peer' },
      { id: 'netscript-next', label: 'NetScript Next', rps: 11269, p99Ms: 11.2, kind: 'next' },
      { id: 'go-gin-gorm', label: 'Gin 1.12 + GORM', rps: 9117, p99Ms: 23.0, kind: 'peer' },
      { id: 'spring', label: 'Spring Boot 4.2', rps: 8833, p99Ms: 38.0, kind: 'peer' },
      { id: 'netscript-012', label: 'NetScript 0.0.12', rps: 5530, p99Ms: 40.0, kind: 'stable' },
      { id: 'express-prisma', label: 'Express 5 + Prisma 7', rps: 4839, p99Ms: 39.6, kind: 'peer' },
      { id: 'nestjs', label: 'NestJS 12', rps: 4651, p99Ms: 47.5, kind: 'peer' },
      { id: 'rails', label: 'Rails 8.1', rps: 2280, p99Ms: 50.8, kind: 'peer' },
      { id: 'nextjs', label: 'Next.js 16', rps: 2102, p99Ms: 91.4, kind: 'peer' },
      { id: 'fastapi', label: 'FastAPI 0.168', rps: 1616, p99Ms: 414.2, kind: 'peer' },
      { id: 'django-drf', label: 'Django REST 3.18', rps: 931, p99Ms: 210.8, kind: 'peer' },
      { id: 'laravel-octane', label: 'Laravel 13 Octane', rps: 732, p99Ms: 134.8, kind: 'peer' },
      { id: 'laravel-fpm', label: 'Laravel 13 PHP-FPM', rps: 236, p99Ms: 402.2, kind: 'peer' },
    ],
    4: [
      {
        id: 'netscript-next',
        label: 'NetScript Next',
        rps: 15218,
        p99Ms: 10.4,
        kind: 'next',
        infraLimited: true,
      },
      { id: 'go-gin-gorm', label: 'Gin 1.12 + GORM', rps: 13189, p99Ms: 15.5, kind: 'peer' },
      { id: 'spring', label: 'Spring Boot 4.2', rps: 11976, p99Ms: 16.6, kind: 'peer' },
      { id: 'dotnet-minimal', label: 'ASP.NET Core 10', rps: 11393, p99Ms: 14.0, kind: 'peer' },
      { id: 'express-prisma', label: 'Express 5 + Prisma 7', rps: 7107, p99Ms: 30.5, kind: 'peer' },
      { id: 'netscript-012', label: 'NetScript 0.0.12', rps: 6554, p99Ms: 29.4, kind: 'stable' },
      { id: 'nestjs', label: 'NestJS 12', rps: 5220, p99Ms: 42.3, kind: 'peer' },
      { id: 'rails', label: 'Rails 8.1', rps: 2943, p99Ms: 35.1, kind: 'peer' },
      { id: 'nextjs', label: 'Next.js 16', rps: 2716, p99Ms: 77.2, kind: 'peer' },
      { id: 'fastapi', label: 'FastAPI 0.168', rps: 1964, p99Ms: 177.9, kind: 'peer' },
      { id: 'django-drf', label: 'Django REST 3.18', rps: 1249, p99Ms: 201.8, kind: 'peer' },
      { id: 'laravel-octane', label: 'Laravel 13 Octane', rps: 1038, p99Ms: 93.6, kind: 'peer' },
      { id: 'laravel-fpm', label: 'Laravel 13 PHP-FPM', rps: 310, p99Ms: 287.5, kind: 'peer' },
    ],
  },
};

export const FULL_APP_SCALING_SERIES: readonly ScalingSeries[] = [
  { id: 'nextjs', label: 'Next.js 16', kind: 'subtle', values: [652, 1138, 1432] },
  { id: 'netscript-012', label: 'NetScript 0.0.12', kind: 'stable', values: [957, 2149, 1960] },
  { id: 'nestjs', label: 'NestJS 12', kind: 'peer', values: [1307, 2255, 2676] },
  { id: 'spring', label: 'Spring Boot 4.2', kind: 'spring', values: [1930, 3613, 6205] },
  { id: 'netscript-next', label: 'NetScript Next', kind: 'next', values: [2264, 4616, 5934] },
];

export const SCALING_SUMMARY_ROWS: readonly [string, string][] = [
  ['NetScript 0.0.12 (4v)', '1,960 req/s'],
  ['SLO capacity (<100 ms)', '5,980 req/s'],
  ['vs Spring Boot (1v / 2v)', '+17% / +28%'],
  ['vs NestJS 12 (4v)', '2.22×'],
  ['Idle / peak RAM (4v)', '41 / 149 MiB'],
];

export const WORKLOAD_MIX = [
  { label: 'List', pct: 40, token: 'next' },
  { label: 'Detail', pct: 35, token: 'stable' },
  { label: 'Create', pct: 10, token: 'spring' },
  { label: 'Update', pct: 10, token: 'accent' },
  { label: 'Delete', pct: 5, token: 'ink' },
] as const;

/** Default-vs-default comparison from `pg18-features/SUMMARY.md` (1 vCPU, NetScript 0.0.11 baseline). */
export const STAMPEDE_ROWS: readonly StampedeRow[] = [
  {
    stack: 'NetScript 0.0.11 (@netscript/kv singleflight)',
    loads: '1.0×',
    p99Ms: '139',
    cpuMs: '22.0',
    highlight: true,
  },
  { stack: "Next.js 16 ('use cache', in-memory)", loads: '1.0×', p99Ms: '321', cpuMs: '143' },
  { stack: 'Laravel 13 Octane (Cache::remember)', loads: '3.0×', p99Ms: '519', cpuMs: '179' },
  { stack: 'Laravel 13 PHP-FPM (Cache::remember)', loads: '7.0×', p99Ms: '1,615', cpuMs: '684' },
];

/** Tuned-vs-tuned comparison from `pg18-features/SUMMARY.md` (plus Next.js custom baseline, which has no tuned variant). */
export const WEBHOOK_ROWS: readonly WebhookRow[] = [
  {
    stack: 'NetScript 0.0.11 (inbox as queue, tuned)',
    rps: '4,780',
    p99Ms: '6.35',
    recoveryMs: '112 ms',
    highlight: true,
  },
  {
    stack: 'Next.js 16 (custom crypto + Node worker)',
    rps: '1,644',
    p99Ms: '6.93',
    recoveryMs: '102 ms',
  },
  {
    stack: 'Laravel 13 Octane (atomic lock, tuned)',
    rps: '310',
    p99Ms: '13.9',
    recoveryMs: '75.0 ms',
  },
  {
    stack: 'Laravel 13 PHP-FPM (atomic lock, tuned)',
    rps: '82.1',
    p99Ms: '4,163',
    recoveryMs: '123 ms',
  },
];

/** Single-run 1-vCPU DinD matrix (`2026-12-18-fresh3-multi-runtime-spike`) on the `origin/next` Fresh 3 app. */
export const FRESH3_RUNTIME_ROWS: readonly FreshRuntimeRow[] = [
  {
    target: 'Bun 1.5 AOT (--trim --asset public)',
    rps: 1069,
    p99Ms: 30.1,
    ramMiB: '4.0 / 32.1',
    imageMB: '153 MB',
    kind: 'next',
  },
  {
    target: 'Bun 1.5 (bun run, Nitro bun)',
    rps: 1124,
    p99Ms: 31.5,
    ramMiB: '13.9 / 55.1',
    imageMB: '294 MB',
    kind: 'peer',
  },
  {
    target: 'Node 24.24 LTS (node-server)',
    rps: 1122,
    p99Ms: 32.4,
    ramMiB: '28.2 / 277.1',
    imageMB: '232 MB',
    kind: 'peer',
  },
  {
    target: 'Node 26.15 Latest (node-server)',
    rps: 1024,
    p99Ms: 33.8,
    ramMiB: '29.9 / 231.3',
    imageMB: '263 MB',
    kind: 'peer',
  },
  {
    target: 'Deno 2.9.8 (deno-server)',
    rps: 1007,
    p99Ms: 29.3,
    ramMiB: '25.7 / 198.9',
    imageMB: '177 MB',
    kind: 'peer',
  },
];

/** Single-run Chromium 156 proof (`deno-server-dind-next-converged.json` in `2026-12-17-fresh3-s7`). */
export const CHROMIUM_CWV_ROWS: readonly BrowserMetricRow[] = [
  { metric: 'Cold / warm Lighthouse', value: '99 / 100 · 100', accent: true },
  { metric: 'Accessibility / SEO', value: '100 / 100' },
  { metric: 'Client JS (gzip on /)', value: '28.14 KB', accent: true },
  { metric: 'Streaming TTFC (p50 / p95)', value: '1.10 / 1.92 ms' },
  { metric: 'Warm FCP / LCP', value: '226 / 232 ms' },
  { metric: 'CLS / TBT', value: '0.000 / 0 ms' },
  { metric: 'Live SSE DOM (p50 / p99)', value: '13.8 / 22.8 ms' },
];

/** Exact 6-column `pg18-matrix` `batteries` manifests for the 11 framework rows shown (NetScript + 10 peer families covering all 11 ORM peer apps). */
export const IMPLEMENTATION_COLUMNS = [
  'Validation',
  'Auth',
  'Rate limits',
  'Cache',
  'Writes',
  'Tracing',
] as const;

export const IMPLEMENTATION_ROWS: readonly ImplementationRow[] = [
  {
    name: 'NetScript (0.0.12 & Next)',
    highlight: true,
    features: ['framework', 'framework', 'custom', 'framework', 'framework', 'framework'],
  },
  {
    name: 'Laravel 13 (Octane / FPM)',
    features: ['framework', 'framework', 'framework', 'framework', 'framework', 'package'],
  },
  {
    name: 'NestJS 12',
    features: ['framework', 'framework', 'framework', 'framework', 'custom', 'package'],
  },
  {
    name: 'Spring Boot 4.2',
    features: ['framework', 'framework', 'custom', 'framework', 'custom', 'framework'],
  },
  {
    name: 'Rails 8.1',
    features: ['framework', 'framework', 'custom', 'framework', 'framework', 'package'],
  },
  {
    name: 'ASP.NET Core 10',
    features: ['framework', 'framework', 'custom', 'framework', 'custom', 'package'],
  },
  {
    name: 'Django REST 3.18',
    features: ['framework', 'framework', 'custom', 'framework', 'custom', 'package'],
  },
  {
    name: 'FastAPI 0.168',
    features: ['framework', 'framework', 'custom', 'custom', 'custom', 'package'],
  },
  {
    name: 'Next.js 16',
    features: ['package', 'custom', 'custom', 'custom', 'custom', 'package'],
  },
  {
    name: 'Express 5 + Prisma 7',
    features: ['package', 'custom', 'custom', 'custom', 'custom', 'package'],
  },
  {
    name: 'Gin 1.12 + GORM',
    features: ['package', 'custom', 'custom', 'custom', 'custom', 'package'],
  },
];

export const GENERATIONAL_DUMBBELL_ROWS: readonly DumbbellRow[] = [
  {
    label: 'Cold start, raw (1 vCPU, n=15)',
    nextValue: 130,
    stableValue: 385,
    nextDisplay: '130 ms',
    stableDisplay: '385 ms',
    delta: '-66%',
  },
  {
    label: 'Cold start, full app (1 vCPU, n=15)',
    nextValue: 137,
    stableValue: 651,
    nextDisplay: '137 ms',
    stableDisplay: '651 ms',
    delta: '-79%',
  },
  {
    label: 'Idle memory (4 vCPU full app)',
    nextValue: 41,
    stableValue: 532,
    nextDisplay: '41 MiB',
    stableDisplay: '532 MiB',
    delta: '-92%',
  },
  {
    label: 'Peak memory (4 vCPU full app)',
    nextValue: 149,
    stableValue: 1068,
    nextDisplay: '149 MiB',
    stableDisplay: '1,068 MiB',
    delta: '-86%',
  },
  {
    label: 'App CPU at 50 req/s (4 vCPU full app)',
    nextValue: 2.04,
    stableValue: 4.49,
    nextDisplay: '2.04 ms',
    stableDisplay: '4.49 ms',
    delta: '-55%',
  },
  {
    label: 'Container image (app)',
    nextValue: 164,
    stableValue: 182,
    nextDisplay: '164 MiB',
    stableDisplay: '182 MiB',
    delta: '-10%',
  },
];
