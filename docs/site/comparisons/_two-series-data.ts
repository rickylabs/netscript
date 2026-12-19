/**
 * Verified two-series benchmark dataset for `/comparisons/benchmarks/`.
 *
 * Shows two NetScript series:
 * - **NetScript-stable** (the release line on Deno 2.9.8 + Prisma 7)
 * - **NetScript-next** (prototype of the coming release, Drizzle 1.0 + Hono 5 + oRPC v2 + Fresh 3 + Bun 1.5 AOT `--trim`)
 *
 * Receipts:
 * - PG18 Matrix: `marketing-20261218` (24/24 trials, 2 randomized blocks × 64 connections, 0 failed)
 * - Cold Start: `cold-marketing-20261218` (60/60 trials, n=15 per cell, 1 vCPU)
 * - Fresh 3 Multi-Runtime: `2026-12-18-fresh3-multi-runtime-spike` (1 vCPU DinD, 5 passing 6/6 targets)
 * - Fresh 3 Real Browser: `2026-12-17-fresh3-s7` (`deno-server-dind-next-converged.json`, Chromium 156)
 * - Server-rendered page comparison: `results/subsystems/wave2` track S1 (same page, 1 vCPU, 16 connections)
 * - Capability matrix: `capabilities/matrix.json` (documentation sources per cell)
 */

export type SeriesKind = 'next' | 'stable' | 'peer';
export type CpuBudget = 1 | 2 | 4;
export type WorkloadMode = 'batteries' | 'raw';

/** Language families a reader can filter by. NetScript stays visible in every filter. */
export type Cohort = 'netscript' | 'typescript' | 'compiled' | 'dynamic';

export interface Pg18RankRow {
  readonly id: string;
  readonly label: string;
  readonly rps: number;
  readonly p99Ms: number;
  /** Highest simultaneous memory of all app containers during the same 64-connection run. */
  readonly peakMiB: number;
  readonly kind: SeriesKind;
  readonly cohort: Cohort;
  /** The database, Redis and collector CPUs were over 85% busy, so the stack may go higher. */
  readonly infraLimited?: boolean;
}

export interface WebRenderRow {
  readonly label: string;
  readonly rps: number;
  readonly p99Ms: number;
  readonly jsGzipKB: number;
  readonly interactiveMs: number;
  readonly kind: SeriesKind;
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

export interface FreshRuntimeRow {
  readonly target: string;
  readonly rps: number;
  readonly p99Ms: number;
  readonly ramMiB: string;
  readonly coldStartMs: number;
  readonly imageMB: string;
  readonly kind: SeriesKind;
}

export type FeatureOrigin = 'framework' | 'package' | 'custom' | 'unknown';

export interface CapabilityRow {
  readonly name: string;
  readonly highlight?: boolean;
  readonly features: readonly FeatureOrigin[];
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
  repoUrl:
    'https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/main/results/2026-12-netscript-010-spike',
} as const;

export const HERO_KPIS: readonly HeroKpi[] = [
  {
    label: 'Database · 4 vCPU',
    value: '15,218',
    unit: 'req/s',
    highlight: 'First of 13 stacks',
    detail: 'p99 10.4 ms · ns-stable: 6,554',
    accent: true,
  },
  {
    label: 'Full app · 4 vCPU',
    value: '5,934',
    unit: 'req/s',
    highlight: '2.2× NestJS and Express',
    detail: 'p99 38.1 ms · ns-stable: 1,960',
    accent: true,
  },
  {
    label: 'Cold start · 1 vCPU',
    value: '130',
    unit: 'ms',
    highlight: '7 MiB idle, 29 MiB peak',
    detail: 'ns-stable: 385 ms',
  },
  {
    label: 'Fresh 3 · 1 vCPU',
    value: '1,069',
    unit: 'pages/s',
    highlight: '10× Next.js 16',
    detail: '28 vs 134 KB of JavaScript',
  },
];

export const PG18_RANKINGS: Record<WorkloadMode, Record<CpuBudget, readonly Pg18RankRow[]>> = {
  batteries: {
    1: [
      {
        id: 'axum-seaorm',
        label: 'Axum 0.8 + SeaORM',
        rps: 6411,
        p99Ms: 24.4,
        peakMiB: 31,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'go-gin-gorm',
        label: 'Gin 1.12 + GORM',
        rps: 4406,
        p99Ms: 29.8,
        peakMiB: 48,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'ktor',
        label: 'Ktor 3.6',
        rps: 4254,
        p99Ms: 28.8,
        peakMiB: 1159,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'dotnet-minimal',
        label: 'ASP.NET Core 10',
        rps: 2639,
        p99Ms: 42.6,
        peakMiB: 187,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'quarkus',
        label: 'Quarkus 4.0',
        rps: 2479,
        p99Ms: 44.0,
        peakMiB: 799,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'netscript-next',
        label: 'NetScript-next',
        rps: 2264,
        p99Ms: 66.2,
        peakMiB: 51,
        kind: 'next',
        cohort: 'netscript',
      },
      {
        id: 'spring',
        label: 'Spring Boot 4.2',
        rps: 1930,
        p99Ms: 74.7,
        peakMiB: 938,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'phoenix',
        label: 'Phoenix 1.8',
        rps: 1735,
        p99Ms: 73.7,
        peakMiB: 398,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 1447,
        p99Ms: 108.9,
        peakMiB: 201,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'fastify-prisma',
        label: 'Fastify 5 + Prisma 7',
        rps: 1325,
        p99Ms: 126.1,
        peakMiB: 194,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'nestjs',
        label: 'NestJS 12',
        rps: 1307,
        p99Ms: 124.7,
        peakMiB: 228,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'encore-prisma',
        label: 'Encore.ts 1.58 + Prisma 7',
        rps: 967,
        p99Ms: 193.0,
        peakMiB: 220,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'netscript-stable',
        label: 'NetScript-stable',
        rps: 957,
        p99Ms: 165.4,
        peakMiB: 380,
        kind: 'stable',
        cohort: 'netscript',
      },
      {
        id: 'adonis',
        label: 'AdonisJS 7',
        rps: 847,
        p99Ms: 187.1,
        peakMiB: 292,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'nextjs',
        label: 'Next.js 16',
        rps: 652,
        p99Ms: 233.3,
        peakMiB: 233,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'rails',
        label: 'Rails 8.1',
        rps: 437,
        p99Ms: 266.8,
        peakMiB: 523,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'fastapi',
        label: 'FastAPI 0.168',
        rps: 383,
        p99Ms: 410.1,
        peakMiB: 179,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-octane',
        label: 'Laravel 13 Octane',
        rps: 334,
        p99Ms: 305.9,
        peakMiB: 198,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'django-drf',
        label: 'Django REST 3.18',
        rps: 326,
        p99Ms: 408.6,
        peakMiB: 308,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'flask',
        label: 'Flask 3.1',
        rps: 258,
        p99Ms: 733.2,
        peakMiB: 398,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'symfony',
        label: 'Symfony 8.2',
        rps: 110,
        p99Ms: 706.0,
        peakMiB: 128,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-fpm',
        label: 'Laravel 13 PHP-FPM',
        rps: 81,
        p99Ms: 956.4,
        peakMiB: 147,
        kind: 'peer',
        cohort: 'dynamic',
      },
    ],
    2: [
      {
        id: 'go-gin-gorm',
        label: 'Gin 1.12 + GORM',
        rps: 7777,
        p99Ms: 25.2,
        peakMiB: 59,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'dotnet-minimal',
        label: 'ASP.NET Core 10',
        rps: 5298,
        p99Ms: 26.2,
        peakMiB: 197,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'netscript-next',
        label: 'NetScript-next',
        rps: 4616,
        p99Ms: 36.4,
        peakMiB: 91,
        kind: 'next',
        cohort: 'netscript',
      },
      {
        id: 'spring',
        label: 'Spring Boot 4.2',
        rps: 3613,
        p99Ms: 54.4,
        peakMiB: 1111,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 2395,
        p99Ms: 75.5,
        peakMiB: 353,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'nestjs',
        label: 'NestJS 12',
        rps: 2255,
        p99Ms: 90.5,
        peakMiB: 424,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'netscript-stable',
        label: 'NetScript-stable',
        rps: 2149,
        p99Ms: 89.3,
        peakMiB: 667,
        kind: 'stable',
        cohort: 'netscript',
      },
      {
        id: 'nextjs',
        label: 'Next.js 16',
        rps: 1138,
        p99Ms: 152.6,
        peakMiB: 429,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'rails',
        label: 'Rails 8.1',
        rps: 1047,
        p99Ms: 215.2,
        peakMiB: 624,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'fastapi',
        label: 'FastAPI 0.168',
        rps: 732,
        p99Ms: 319.7,
        peakMiB: 314,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-octane',
        label: 'Laravel 13 Octane',
        rps: 644,
        p99Ms: 163.3,
        peakMiB: 232,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'django-drf',
        label: 'Django REST 3.18',
        rps: 639,
        p99Ms: 420.9,
        peakMiB: 454,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-fpm',
        label: 'Laravel 13 PHP-FPM',
        rps: 176,
        p99Ms: 464.1,
        peakMiB: 177,
        kind: 'peer',
        cohort: 'dynamic',
      },
    ],
    4: [
      {
        id: 'go-gin-gorm',
        label: 'Gin 1.12 + GORM',
        rps: 11687,
        p99Ms: 16.3,
        peakMiB: 72,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'dotnet-minimal',
        label: 'ASP.NET Core 10',
        rps: 8086,
        p99Ms: 19.9,
        peakMiB: 261,
        kind: 'peer',
        cohort: 'compiled',
        infraLimited: true,
      },
      {
        id: 'spring',
        label: 'Spring Boot 4.2',
        rps: 6205,
        p99Ms: 29.7,
        peakMiB: 1329,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'netscript-next',
        label: 'NetScript-next',
        rps: 5934,
        p99Ms: 38.1,
        peakMiB: 149,
        kind: 'next',
        cohort: 'netscript',
      },
      {
        id: 'nestjs',
        label: 'NestJS 12',
        rps: 2676,
        p99Ms: 78.4,
        peakMiB: 640,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 2666,
        p99Ms: 75.5,
        peakMiB: 622,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'netscript-stable',
        label: 'NetScript-stable',
        rps: 1960,
        p99Ms: 114.2,
        peakMiB: 1068,
        kind: 'stable',
        cohort: 'netscript',
      },
      {
        id: 'rails',
        label: 'Rails 8.1',
        rps: 1587,
        p99Ms: 133.0,
        peakMiB: 818,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'nextjs',
        label: 'Next.js 16',
        rps: 1432,
        p99Ms: 129.3,
        peakMiB: 795,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'laravel-octane',
        label: 'Laravel 13 Octane',
        rps: 1032,
        p99Ms: 104.7,
        peakMiB: 285,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'fastapi',
        label: 'FastAPI 0.168',
        rps: 1030,
        p99Ms: 201.3,
        peakMiB: 491,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'django-drf',
        label: 'Django REST 3.18',
        rps: 967,
        p99Ms: 178.7,
        peakMiB: 732,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-fpm',
        label: 'Laravel 13 PHP-FPM',
        rps: 263,
        p99Ms: 321.5,
        peakMiB: 204,
        kind: 'peer',
        cohort: 'dynamic',
      },
    ],
  },
  raw: {
    1: [
      {
        id: 'axum-seaorm',
        label: 'Axum 0.8 + SeaORM',
        rps: 8706,
        p99Ms: 14.9,
        peakMiB: 9,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'go-gin-gorm',
        label: 'Gin 1.12 + GORM',
        rps: 7369,
        p99Ms: 22.9,
        peakMiB: 25,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'quarkus',
        label: 'Quarkus 4.0',
        rps: 6913,
        p99Ms: 20.6,
        peakMiB: 274,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'dotnet-minimal',
        label: 'ASP.NET Core 10',
        rps: 6104,
        p99Ms: 20.0,
        peakMiB: 129,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'netscript-next',
        label: 'NetScript-next',
        rps: 6050,
        p99Ms: 18.4,
        peakMiB: 29,
        kind: 'next',
        cohort: 'netscript',
      },
      {
        id: 'ktor',
        label: 'Ktor 3.6',
        rps: 5398,
        p99Ms: 23.0,
        peakMiB: 255,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'spring',
        label: 'Spring Boot 4.2',
        rps: 4298,
        p99Ms: 95.5,
        peakMiB: 492,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'fastify-prisma',
        label: 'Fastify 5 + Prisma 7',
        rps: 3409,
        p99Ms: 52.1,
        peakMiB: 123,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'netscript-stable',
        label: 'NetScript-stable',
        rps: 3107,
        p99Ms: 61.0,
        peakMiB: 224,
        kind: 'stable',
        cohort: 'netscript',
      },
      {
        id: 'phoenix',
        label: 'Phoenix 1.8',
        rps: 3010,
        p99Ms: 43.4,
        peakMiB: 236,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 2938,
        p99Ms: 56.5,
        peakMiB: 116,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'nestjs',
        label: 'NestJS 12',
        rps: 2489,
        p99Ms: 70.5,
        peakMiB: 112,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'encore-prisma',
        label: 'Encore.ts 1.58 + Prisma 7',
        rps: 1580,
        p99Ms: 84.1,
        peakMiB: 133,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'nextjs',
        label: 'Next.js 16',
        rps: 1320,
        p99Ms: 139.6,
        peakMiB: 182,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'adonis',
        label: 'AdonisJS 7',
        rps: 1293,
        p99Ms: 87.4,
        peakMiB: 98,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'rails',
        label: 'Rails 8.1',
        rps: 1249,
        p99Ms: 85.1,
        peakMiB: 169,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'fastapi',
        label: 'FastAPI 0.168',
        rps: 768,
        p99Ms: 605.2,
        peakMiB: 78,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'flask',
        label: 'Flask 3.1',
        rps: 616,
        p99Ms: 330.2,
        peakMiB: 219,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'django-drf',
        label: 'Django REST 3.18',
        rps: 468,
        p99Ms: 195.8,
        peakMiB: 177,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-octane',
        label: 'Laravel 13 Octane',
        rps: 358,
        p99Ms: 261.1,
        peakMiB: 119,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'symfony',
        label: 'Symfony 8.2',
        rps: 187,
        p99Ms: 463.6,
        peakMiB: 63,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-fpm',
        label: 'Laravel 13 PHP-FPM',
        rps: 123,
        p99Ms: 645.1,
        peakMiB: 68,
        kind: 'peer',
        cohort: 'dynamic',
      },
    ],
    2: [
      {
        id: 'dotnet-minimal',
        label: 'ASP.NET Core 10',
        rps: 11621,
        p99Ms: 11.6,
        peakMiB: 137,
        kind: 'peer',
        cohort: 'compiled',
        infraLimited: true,
      },
      {
        id: 'netscript-next',
        label: 'NetScript-next',
        rps: 11269,
        p99Ms: 11.2,
        peakMiB: 63,
        kind: 'next',
        cohort: 'netscript',
      },
      {
        id: 'go-gin-gorm',
        label: 'Gin 1.12 + GORM',
        rps: 9117,
        p99Ms: 23.0,
        peakMiB: 53,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'spring',
        label: 'Spring Boot 4.2',
        rps: 8832,
        p99Ms: 38.0,
        peakMiB: 491,
        kind: 'peer',
        cohort: 'compiled',
      },
      {
        id: 'netscript-stable',
        label: 'NetScript-stable',
        rps: 5530,
        p99Ms: 40.0,
        peakMiB: 450,
        kind: 'stable',
        cohort: 'netscript',
      },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 4839,
        p99Ms: 39.6,
        peakMiB: 252,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'nestjs',
        label: 'NestJS 12',
        rps: 4651,
        p99Ms: 47.5,
        peakMiB: 249,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'rails',
        label: 'Rails 8.1',
        rps: 2280,
        p99Ms: 50.8,
        peakMiB: 242,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'nextjs',
        label: 'Next.js 16',
        rps: 2102,
        p99Ms: 91.4,
        peakMiB: 381,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'fastapi',
        label: 'FastAPI 0.168',
        rps: 1616,
        p99Ms: 414.2,
        peakMiB: 182,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'django-drf',
        label: 'Django REST 3.18',
        rps: 931,
        p99Ms: 210.8,
        peakMiB: 277,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-octane',
        label: 'Laravel 13 Octane',
        rps: 732,
        p99Ms: 134.8,
        peakMiB: 125,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-fpm',
        label: 'Laravel 13 PHP-FPM',
        rps: 236,
        p99Ms: 402.2,
        peakMiB: 90,
        kind: 'peer',
        cohort: 'dynamic',
      },
    ],
    4: [
      {
        id: 'netscript-next',
        label: 'NetScript-next',
        rps: 15218,
        p99Ms: 10.4,
        peakMiB: 119,
        kind: 'next',
        cohort: 'netscript',
        infraLimited: true,
      },
      {
        id: 'go-gin-gorm',
        label: 'Gin 1.12 + GORM',
        rps: 13189,
        p99Ms: 15.5,
        peakMiB: 42,
        kind: 'peer',
        cohort: 'compiled',
        infraLimited: true,
      },
      {
        id: 'spring',
        label: 'Spring Boot 4.2',
        rps: 11976,
        p99Ms: 16.6,
        peakMiB: 549,
        kind: 'peer',
        cohort: 'compiled',
        infraLimited: true,
      },
      {
        id: 'dotnet-minimal',
        label: 'ASP.NET Core 10',
        rps: 11393,
        p99Ms: 14.0,
        peakMiB: 166,
        kind: 'peer',
        cohort: 'compiled',
        infraLimited: true,
      },
      {
        id: 'express-prisma',
        label: 'Express 5 + Prisma 7',
        rps: 7107,
        p99Ms: 30.5,
        peakMiB: 446,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'netscript-stable',
        label: 'NetScript-stable',
        rps: 6554,
        p99Ms: 29.4,
        peakMiB: 849,
        kind: 'stable',
        cohort: 'netscript',
      },
      {
        id: 'nestjs',
        label: 'NestJS 12',
        rps: 5220,
        p99Ms: 42.3,
        peakMiB: 461,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'rails',
        label: 'Rails 8.1',
        rps: 2943,
        p99Ms: 35.1,
        peakMiB: 395,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'nextjs',
        label: 'Next.js 16',
        rps: 2716,
        p99Ms: 77.2,
        peakMiB: 737,
        kind: 'peer',
        cohort: 'typescript',
      },
      {
        id: 'fastapi',
        label: 'FastAPI 0.168',
        rps: 1964,
        p99Ms: 177.9,
        peakMiB: 338,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'django-drf',
        label: 'Django REST 3.18',
        rps: 1249,
        p99Ms: 201.9,
        peakMiB: 484,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-octane',
        label: 'Laravel 13 Octane',
        rps: 1038,
        p99Ms: 93.6,
        peakMiB: 152,
        kind: 'peer',
        cohort: 'dynamic',
      },
      {
        id: 'laravel-fpm',
        label: 'Laravel 13 PHP-FPM',
        rps: 310,
        p99Ms: 287.5,
        peakMiB: 114,
        kind: 'peer',
        cohort: 'dynamic',
      },
    ],
  },
};

export const FULL_APP_SCALING_SERIES: readonly ScalingSeries[] = [
  { id: 'nextjs', label: 'Next.js 16', kind: 'subtle', values: [652, 1138, 1432] },
  { id: 'netscript-stable', label: 'NetScript-stable', kind: 'stable', values: [957, 2149, 1960] },
  { id: 'nestjs', label: 'NestJS 12', kind: 'peer', values: [1307, 2255, 2676] },
  { id: 'spring', label: 'Spring Boot 4.2', kind: 'spring', values: [1930, 3613, 6205] },
  { id: 'netscript-next', label: 'NetScript-next', kind: 'next', values: [2264, 4616, 5934] },
];

export const SCALING_SUMMARY_ROWS: readonly [string, string][] = [
  ['NetScript-stable', '1,960 req/s'],
  ['Load held under 100 ms p99', '5,980 req/s'],
  ['vs Spring Boot, 1 / 2 vCPU', '+17% / +28%'],
  ['vs NestJS 12', '2.22×'],
  ['Idle / peak memory', '41 / 149 MiB'],
];

export const WORKLOAD_MIX = [
  { label: 'List', pct: 40, token: 'next' },
  { label: 'Detail', pct: 35, token: 'stable' },
  { label: 'Create', pct: 10, token: 'spring' },
  { label: 'Update', pct: 10, token: 'accent' },
  { label: 'Delete', pct: 5, token: 'ink' },
] as const;

/** Single-run 1-vCPU DinD matrix (`2026-12-18-fresh3-multi-runtime-spike`) on the `origin/next` Fresh 3 app. */
export const FRESH3_RUNTIME_ROWS: readonly FreshRuntimeRow[] = [
  {
    target: 'Bun 1.5, compiled',
    rps: 1069,
    p99Ms: 30.1,
    ramMiB: '4.0 / 32.1',
    coldStartMs: 511,
    imageMB: '153 MB',
    kind: 'next',
  },
  {
    target: 'Bun 1.5',
    rps: 1124,
    p99Ms: 31.5,
    ramMiB: '13.9 / 55.1',
    coldStartMs: 578,
    imageMB: '294 MB',
    kind: 'peer',
  },
  {
    target: 'Node 24 LTS',
    rps: 1122,
    p99Ms: 32.4,
    ramMiB: '28.2 / 277.1',
    coldStartMs: 604,
    imageMB: '232 MB',
    kind: 'peer',
  },
  {
    target: 'Node 26',
    rps: 1024,
    p99Ms: 33.8,
    ramMiB: '29.9 / 231.3',
    coldStartMs: 594,
    imageMB: '263 MB',
    kind: 'peer',
  },
  {
    target: 'Deno 2.9',
    rps: 1007,
    p99Ms: 29.3,
    ramMiB: '25.7 / 198.9',
    coldStartMs: 2960,
    imageMB: '177 MB',
    kind: 'peer',
  },
];

/**
 * The same 50-post page, 1 vCPU, 16 connections. Peers: `results/subsystems/wave2` track S1.
 * NetScript-next: request rate from the Bun AOT row above, browser figures from the Chromium run below.
 */
export const WEB_RENDER_ROWS: readonly WebRenderRow[] = [
  {
    label: 'Laravel Rust 0.1',
    rps: 10320,
    p99Ms: 4.3,
    jsGzipKB: 0.55,
    interactiveMs: 453,
    kind: 'peer',
  },
  { label: 'Rails 8.1', rps: 2072, p99Ms: 23.3, jsGzipKB: 0.58, interactiveMs: 402, kind: 'peer' },
  {
    label: 'Blazor, .NET 9',
    rps: 1225,
    p99Ms: 31.2,
    jsGzipKB: 51.65,
    interactiveMs: 647,
    kind: 'peer',
  },
  {
    label: 'NetScript-next',
    rps: 1069,
    p99Ms: 30.1,
    jsGzipKB: 28.14,
    interactiveMs: 578,
    kind: 'next',
  },
  {
    label: 'Next.js 16',
    rps: 104,
    p99Ms: 323.2,
    jsGzipKB: 134.39,
    interactiveMs: 1119,
    kind: 'peer',
  },
];

/** Five cold and five warm Chromium 156 Lighthouse runs of NetScript-next on Deno 2.9.8 (`2026-12-17-fresh3-s7`). */
export const BROWSER_FACTS: readonly (readonly [string, string])[] = [
  ['Lighthouse, cold / warm', '99 / 100'],
  ['Accessibility / SEO', '100 / 100'],
  ['First streamed content', '1.10 ms'],
  ['Largest paint, warm', '232 ms'],
  ['Layout shift / blocking', '0 / 0 ms'],
  ['Live update on screen', '13.8 ms'],
];

export const COHORT_FILTERS: readonly (readonly [string, string])[] = [
  ['all', 'All'],
  ['typescript', 'TypeScript'],
  ['compiled', 'Go, Rust, .NET, JVM'],
  ['dynamic', 'PHP, Python, Ruby, Elixir'],
];

/** The build behind every NetScript-stable figure on the page. Change it together with the results. */
export const MEASURED_STABLE_VERSION = '0.0.12-canary.7';

export const METHOD_ROWS: readonly (readonly [string, string])[] = [
  [
    'Hardware',
    'AMD Ryzen 7 255, 8 cores. App, database, and load generator each have their own CPU cores.',
  ],
  ['Limits', 'Every PostgreSQL app gets the same 1, 2, or 4 vCPU and 2 GiB of memory.'],
  [
    'Correctness',
    'Each app passes the same 13 database or 25 full-application checks before it is timed.',
  ],
  [
    'Runs',
    'PostgreSQL results show the faster of two runs. The stable and next cold starts use 15 starts each.',
  ],
  ['Load', '64 connections: 40% list, 35% detail, 10% create, 10% update, 5% delete.'],
  [
    'Web pages',
    '1 vCPU, 4 GiB of memory, and 16 connections. For NetScript-next, pages per second come from the compiled Bun build, and the browser figures from Deno.',
  ],
  [
    'Versions',
    `NetScript-stable was measured on ${MEASURED_STABLE_VERSION}. NetScript-next is a prototype with the upgrades planned for the next release. The preview on JSR does not have all of them yet.`,
  ],
];

/** Ten capabilities from the benchmark repository's `capabilities/matrix.json` (41 capabilities, 11 frameworks). */
export const CAPABILITY_COLUMNS = [
  'Validation',
  'Access control',
  'Rate limits',
  'Stampede protection',
  'Outbox',
  'Background jobs',
  'Durable workflows',
  'Replayable streams',
  'OpenAPI',
  'Tracing',
] as const;

export const CAPABILITY_ROWS: readonly CapabilityRow[] = [
  {
    name: 'NetScript',
    highlight: true,
    features: [
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
    ],
  },
  {
    name: 'Spring Boot 4.2',
    features: [
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'framework',
      'package',
      'unknown',
      'package',
      'framework',
    ],
  },
  {
    name: 'Next.js 16',
    features: [
      'custom',
      'package',
      'framework',
      'framework',
      'package',
      'framework',
      'framework',
      'framework',
      'package',
      'framework',
    ],
  },
  {
    name: 'NestJS 12',
    features: [
      'framework',
      'framework',
      'framework',
      'package',
      'framework',
      'package',
      'framework',
      'package',
      'framework',
      'package',
    ],
  },
  {
    name: 'Laravel 13',
    features: [
      'framework',
      'framework',
      'framework',
      'custom',
      'framework',
      'framework',
      'package',
      'package',
      'package',
      'package',
    ],
  },
  {
    name: 'ASP.NET Core 10',
    features: [
      'framework',
      'framework',
      'package',
      'framework',
      'custom',
      'package',
      'framework',
      'unknown',
      'framework',
      'package',
    ],
  },
  {
    name: 'Rails 8.1',
    features: [
      'framework',
      'package',
      'framework',
      'custom',
      'framework',
      'framework',
      'package',
      'package',
      'package',
      'package',
    ],
  },
  {
    name: 'FastAPI 0.168',
    features: [
      'framework',
      'framework',
      'package',
      'package',
      'package',
      'package',
      'package',
      'custom',
      'framework',
      'framework',
    ],
  },
  {
    name: 'Django REST 3.18',
    features: [
      'framework',
      'framework',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
    ],
  },
  {
    name: 'Gin 1.12',
    features: [
      'framework',
      'package',
      'package',
      'framework',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
    ],
  },
  {
    name: 'Express 5',
    features: [
      'package',
      'custom',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
      'package',
    ],
  },
];

export const GENERATIONAL_DUMBBELL_ROWS: readonly DumbbellRow[] = [
  {
    label: 'Cold start, database only',
    nextValue: 130,
    stableValue: 385,
    nextDisplay: '130 ms',
    stableDisplay: '385 ms',
    delta: '-66%',
  },
  {
    label: 'Cold start, full application',
    nextValue: 137,
    stableValue: 651,
    nextDisplay: '137 ms',
    stableDisplay: '651 ms',
    delta: '-79%',
  },
  {
    label: 'Idle memory',
    nextValue: 41,
    stableValue: 532,
    nextDisplay: '41 MiB',
    stableDisplay: '532 MiB',
    delta: '-92%',
  },
  {
    label: 'Peak memory',
    nextValue: 149,
    stableValue: 1068,
    nextDisplay: '149 MiB',
    stableDisplay: '1,068 MiB',
    delta: '-86%',
  },
  {
    label: 'CPU time per request, database included',
    nextValue: 1.07,
    stableValue: 2.58,
    nextDisplay: '1.07 ms',
    stableDisplay: '2.58 ms',
    delta: '-59%',
  },
  {
    label: 'Container image',
    nextValue: 164,
    stableValue: 182,
    nextDisplay: '164 MiB',
    stableDisplay: '182 MiB',
    delta: '-10%',
  },
];
