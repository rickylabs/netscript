/**
 * Verified cross-framework benchmark dataset anchored to
 * `rickylabs/laravel-framework-benchmarking-2026@8956a0abea5a55dec77768ad5c40d03fbc254448`.
 *
 * All core 1-vCPU runs (`48` k6 runs, `17` cold-start targets), Wave F1–F3 isolated
 * subsystems (`57` baseline targets plus three opt-in variants), and Phase E
 * 11-feature PG 18 enterprise runs were measured sequentially under pinned Docker
 * resource limits on `AMD Ryzen 7 255`.
 */

export type CohortKey = 'all' | 'typescript' | 'enterprise' | 'compiled' | 'dynamic';

export interface CoreFrameworkRow {
  readonly id: string;
  readonly name: string;
  readonly stack: string;
  readonly cohort: Exclude<CohortKey, 'all'>;
  readonly db: 'mysql' | 'postgres';
  readonly rampRps: number;
  readonly rampPreKneeRps?: number;
  readonly rampP50Ms: number;
  readonly rampP99Ms: number;
  readonly steadyP50Ms: number;
  readonly steadyP99Ms: number;
  readonly steadyRamMiB: number;
  readonly rampPeakRamMiB: number;
  readonly idleRamMiB: number;
  readonly coldStartP50Ms: number;
  readonly coldStartP95Ms: number;
  readonly imageMB: number;
  readonly ceilingRps?: number;
  readonly equalLoad975P99Ms?: number | null;
  readonly equalLoad975AchievedRps?: number;
  readonly equalLoad500P99Ms?: number | null;
  readonly equalLoad500AchievedRps?: number;
  readonly isNetScript?: boolean;
  readonly isOptInOrVariant?: boolean;
  readonly priorV010RampRps?: number;
  readonly note?: string;
}

export interface EnterpriseSloSeries {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly variant: 'default' | 'optin' | 'baseline' | 'encore' | 'rust';
  readonly imageMB: number;
  readonly sidecars: number;
  readonly sidecarNames: string;
  readonly coldStartP50Ms: number;
  readonly idleRamMiB: number;
  readonly coreSlos: readonly {
    readonly vcpu: 1 | 2 | 4;
    readonly sloRps: number;
    readonly nextFailRps: number;
    readonly nextFailP99Ms: number;
    readonly winP50Ms: number;
    readonly winP99Ms: number;
    readonly peakWholeRamMiB: number;
  }[];
  readonly scaling2v: number;
  readonly scaling4v: number;
}

export interface LeapDeltaRow {
  readonly id: string;
  readonly label: string;
  readonly track: string;
  readonly unit: string;
  readonly v010: number;
  readonly v011Default: number;
  readonly v011OptIn?: number;
  readonly optInLabel?: string;
  readonly deltaPct: string;
  readonly optInDeltaPct?: string;
}

export interface SubsystemPeerRow {
  readonly stack: string;
  readonly isNetScript?: boolean;
  readonly isOptIn?: boolean;
  readonly primaryValue: number;
  readonly secondaryLabel: string;
  readonly ramMiB: number;
  readonly imageMB: number;
  readonly highlight?: string;
}

export interface SubsystemTrackPanel {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly metricLabel: string;
  readonly unit: string;
  readonly higherIsBetter: boolean;
  readonly optInCallout?: string;
  readonly peers: readonly SubsystemPeerRow[];
}

export interface ParityCapabilityRow {
  readonly capability: string;
  readonly netscript: 'built-in' | 'opt-in';
  readonly encore: 'built-in' | 'sidecar' | 'sidecar-redis' | 'manual' | 'none';
  readonly nestjs: 'built-in' | 'ecosystem' | 'manual' | 'none';
  readonly nextjs: 'built-in' | 'ecosystem' | 'manual';
  readonly spring: 'built-in' | 'ecosystem' | 'manual';
  readonly dotnet: 'built-in' | 'ecosystem' | 'manual';
  readonly laravelRust: 'built-in' | 'manual' | 'none';
}

export interface S11OtelTaxRow {
  readonly id: string;
  readonly name: string;
  readonly off200Rps: number;
  readonly off10kRps: number;
  readonly off100kRps: number;
  readonly on200Rps: number;
  readonly on10kRps: number;
  readonly on100kRps: number;
  readonly delta10kPct: number;
  readonly ramOffMiB: number;
  readonly ramOnMiB: number;
}

export const CORE_MYSQL_AND_PG_FRAMEWORKS: readonly CoreFrameworkRow[] = [
  {
    id: 'rocket',
    name: 'Rocket 0.5',
    stack: 'Rust + SeaORM',
    cohort: 'compiled',
    db: 'mysql',
    rampRps: 1991.4,
    ceilingRps: 3448.9,
    rampP50Ms: 1.46,
    rampP99Ms: 33.80,
    steadyP50Ms: 1.45,
    steadyP99Ms: 4.50,
    steadyRamMiB: 4.6,
    rampPeakRamMiB: 12.8,
    idleRamMiB: 1.5,
    coldStartP50Ms: 170,
    coldStartP95Ms: 222,
    imageMB: 93.5,
    equalLoad500P99Ms: 4.90,
    equalLoad975P99Ms: 16.59,
    note: 'Raw compiled Rust HTTP/ORM ceiling leader (minimal feature surface).',
  },
  {
    id: 'beego-go',
    name: 'Beego 2',
    stack: 'Go + Beego ORM',
    cohort: 'compiled',
    db: 'mysql',
    rampRps: 1991.5,
    ceilingRps: 2992.4,
    rampP50Ms: 1.04,
    rampP99Ms: 31.66,
    steadyP50Ms: 1.38,
    steadyP99Ms: 3.10,
    steadyRamMiB: 11.4,
    rampPeakRamMiB: 29.0,
    idleRamMiB: 7.1,
    coldStartP50Ms: 136,
    coldStartP95Ms: 197,
    imageMB: 1558.0,
    equalLoad500P99Ms: 5.76,
    equalLoad975P99Ms: 13.40,
    note: 'Retains full Go SDK in cloud-migrate image (1,558 MB).',
  },
  {
    id: 'laravel-rust',
    name: 'Laravel Rust',
    stack: 'Rust + Axum + SQLx',
    cohort: 'compiled',
    db: 'mysql',
    rampRps: 1974.7,
    ceilingRps: 1986.7,
    rampP50Ms: 1.76,
    rampP99Ms: 63.35,
    steadyP50Ms: 1.59,
    steadyP99Ms: 3.55,
    steadyRamMiB: 9.1,
    rampPeakRamMiB: 36.7,
    idleRamMiB: 6.6,
    coldStartP50Ms: 131,
    coldStartP95Ms: 200,
    imageMB: 116.2,
    equalLoad500P99Ms: 5.95,
    equalLoad975P99Ms: 6.96,
    note: '11.9x higher MySQL ramp than Laravel PHP; PG 18 ceiling reaches 2,750.8 RPS.',
  },
  {
    id: 'encore-ts',
    name: 'Encore.ts',
    stack: 'Rust daemon + V8 + mysql2',
    cohort: 'typescript',
    db: 'mysql',
    rampRps: 1475.3,
    rampPreKneeRps: 1438.8,
    rampP50Ms: 417.04,
    rampP99Ms: 681.18,
    steadyP50Ms: 2.35,
    steadyP99Ms: 5.69,
    steadyRamMiB: 67.8,
    rampPeakRamMiB: 264.6,
    idleRamMiB: 24.3,
    coldStartP50Ms: 231,
    coldStartP95Ms: 314,
    imageMB: 275.3,
    equalLoad500P99Ms: 10.81,
    equalLoad975P99Ms: 16.68,
    note: 'Uses raw mysql2 on MySQL; native SQLDatabase is PG-only (609.9 post-knee RPS).',
  },
  {
    id: 'nestjs',
    name: 'NestJS 11',
    stack: 'Express + TypeORM (Node)',
    cohort: 'typescript',
    db: 'mysql',
    rampRps: 1318.1,
    rampPreKneeRps: 1258.7,
    rampP50Ms: 140.91,
    rampP99Ms: 240.60,
    steadyP50Ms: 3.02,
    steadyP99Ms: 11.31,
    steadyRamMiB: 100.9,
    rampPeakRamMiB: 268.0,
    idleRamMiB: 58.9,
    coldStartP50Ms: 1146,
    coldStartP95Ms: 1349,
    imageMB: 284.4,
    equalLoad500P99Ms: 20.25,
    equalLoad975P99Ms: 29.91,
    note: 'Leads pure-TS raw MySQL without Prisma hydration overhead.',
  },
  {
    id: 'netscript-pg',
    name: 'NetScript (PG 18)',
    stack: 'Deno 2.9 + Hono + Prisma 7',
    cohort: 'typescript',
    db: 'postgres',
    rampRps: 1071.8,
    rampPreKneeRps: 1008.8,
    rampP50Ms: 344.36,
    rampP99Ms: 572.24,
    steadyP50Ms: 2.67,
    steadyP99Ms: 6.87,
    steadyRamMiB: 278.5,
    rampPeakRamMiB: 636.5,
    idleRamMiB: 151.1,
    coldStartP50Ms: 979,
    coldStartP95Ms: 1408,
    imageMB: 625.0,
    equalLoad500P99Ms: 12.25,
    equalLoad975P99Ms: 31.06,
    isNetScript: true,
    priorV010RampRps: 1258.6,
    note:
      'Read-only PG 18 ramp. At about 500 RPS, p99 was 12.25 ms for NetScript and 270.42 ms for Encore.ts.',
  },
  {
    id: 'java-spring',
    name: 'Java Spring Boot 3.5',
    stack: 'Java 21 + Web MVC + JPA',
    cohort: 'enterprise',
    db: 'mysql',
    rampRps: 1031.1,
    rampPreKneeRps: 1008.6,
    rampP50Ms: 134.57,
    rampP99Ms: 1375.83,
    steadyP50Ms: 9.30,
    steadyP99Ms: 27.90,
    steadyRamMiB: 257.9,
    rampPeakRamMiB: 429.9,
    idleRamMiB: 213.7,
    coldStartP50Ms: 13072,
    coldStartP95Ms: 13672,
    imageMB: 373.9,
    equalLoad500P99Ms: 31.70,
    equalLoad975P99Ms: 80.02,
    note: '13,072 ms JVM cold start (30.5x slower than compiled NetScript).',
  },
  {
    id: 'netscript-mysql',
    name: 'NetScript (Source)',
    stack: 'Deno 2.9 + Hono + Prisma 7',
    cohort: 'typescript',
    db: 'mysql',
    rampRps: 1005.7,
    rampP50Ms: 6.11,
    rampP99Ms: 50.82,
    steadyP50Ms: 2.39,
    steadyP99Ms: 10.93,
    steadyRamMiB: 350.0,
    rampPeakRamMiB: 639.8,
    idleRamMiB: 168.3,
    coldStartP50Ms: 939,
    coldStartP95Ms: 1191,
    imageMB: 622.3,
    equalLoad500P99Ms: 17.20,
    equalLoad975P99Ms: 44.11,
    isNetScript: true,
    priorV010RampRps: 1174.7,
    note: '@975 RPS p99 improved 123.06 -> 44.11 ms in v0.0.11-canary.2; moving to Drizzle v1.',
  },
  {
    id: 'netscript-compiled-pg',
    name: 'NetScript Compiled (PG)',
    stack: 'deno compile AOT + PG 18',
    cohort: 'enterprise',
    db: 'postgres',
    rampRps: 980.2,
    rampP50Ms: 3.03,
    rampP99Ms: 38.47,
    steadyP50Ms: 2.84,
    steadyP99Ms: 7.87,
    steadyRamMiB: 143.6,
    rampPeakRamMiB: 309.4,
    idleRamMiB: 70.0,
    coldStartP50Ms: 379,
    coldStartP95Ms: 461,
    imageMB: 189.1,
    equalLoad500P99Ms: 33.52,
    equalLoad975P99Ms: 38.47,
    isNetScript: true,
    priorV010RampRps: 1042.4,
    note: '189.1 MB image & 379 ms cold start; 1.61x higher PG ramp than Encore PG.',
  },
  {
    id: 'netscript-compiled',
    name: 'NetScript Compiled',
    stack: 'deno compile AOT + MySQL',
    cohort: 'enterprise',
    db: 'mysql',
    rampRps: 976.8,
    rampP50Ms: 4.75,
    rampP99Ms: 57.47,
    steadyP50Ms: 2.65,
    steadyP99Ms: 9.44,
    steadyRamMiB: 174.1,
    rampPeakRamMiB: 356.5,
    idleRamMiB: 88.0,
    coldStartP50Ms: 428,
    coldStartP95Ms: 550,
    imageMB: 190.0,
    equalLoad500P99Ms: 28.37,
    equalLoad975P99Ms: 57.47,
    isNetScript: true,
    priorV010RampRps: 1122.0,
    note: 'Zero overload crashes (ExitCode: 0); smaller image than .NET 9, Next, Nest, Encore.',
  },
  {
    id: 'dotnet-aspnet',
    name: '.NET 9 ASP.NET Core',
    stack: 'C# MVC + EF Core 9',
    cohort: 'enterprise',
    db: 'mysql',
    rampRps: 905.0,
    rampP50Ms: 20.32,
    rampP99Ms: 122.80,
    steadyP50Ms: 5.58,
    steadyP99Ms: 14.46,
    steadyRamMiB: 80.5,
    rampPeakRamMiB: 180.8,
    idleRamMiB: 48.4,
    coldStartP50Ms: 635,
    coldStartP95Ms: 717,
    imageMB: 230.4,
    equalLoad500P99Ms: 52.59,
    equalLoad975P99Ms: 122.80,
    equalLoad975AchievedRps: 905.0,
    note: '18.16 s Docker build; trails NetScript on MySQL throughput and equal-load latency.',
  },
  {
    id: 'encore-ts-pg',
    name: 'Encore.ts (PG 18)',
    stack: 'Rust SQLDatabase (N-API)',
    cohort: 'typescript',
    db: 'postgres',
    rampRps: 609.9,
    rampP50Ms: 1245.16,
    rampP99Ms: 1472.36,
    steadyP50Ms: 3.73,
    steadyP99Ms: 11.24,
    steadyRamMiB: 61.1,
    rampPeakRamMiB: 329.3,
    idleRamMiB: 16.7,
    coldStartP50Ms: 170,
    coldStartP95Ms: 245,
    imageMB: 271.6,
    ceilingRps: 365.5,
    equalLoad500P99Ms: 270.42,
    equalLoad975P99Ms: null,
    note: 'Per-row async iterator N-API crossing saturates PG 18 early vs NetScript PG.',
  },
  {
    id: 'nextjs',
    name: 'Next.js 16',
    stack: 'App Router + Prisma 7',
    cohort: 'typescript',
    db: 'mysql',
    rampRps: 558.2,
    rampPreKneeRps: 505.3,
    rampP50Ms: 307.54,
    rampP99Ms: 500.92,
    steadyP50Ms: 4.33,
    steadyP99Ms: 13.08,
    steadyRamMiB: 211.0,
    rampPeakRamMiB: 644.3,
    idleRamMiB: 90.5,
    coldStartP50Ms: 702,
    coldStartP95Ms: 834,
    imageMB: 279.6,
    equalLoad500P99Ms: 64.40,
    equalLoad975P99Ms: null,
    note: 'MySQL 8.4 with Prisma 7. This run has no PostgreSQL result.',
  },
  {
    id: 'rails',
    name: 'Rails 8.1',
    stack: 'Ruby + ActiveRecord + Puma',
    cohort: 'dynamic',
    db: 'mysql',
    rampRps: 461.9,
    rampP50Ms: 109.27,
    rampP99Ms: 370.97,
    steadyP50Ms: 4.01,
    steadyP99Ms: 25.76,
    steadyRamMiB: 122.7,
    rampPeakRamMiB: 182.2,
    idleRamMiB: 97.8,
    coldStartP50Ms: 1771,
    coldStartP95Ms: 1968,
    imageMB: 582.6,
    equalLoad500P99Ms: 370.97,
    equalLoad500AchievedRps: 461.9,
    equalLoad975P99Ms: null,
    note: 'Compact 231 API SLOC; 1,771 ms cold start and 461.9 RPS ceiling.',
  },
  {
    id: 'django-drf',
    name: 'Django 5.2 + DRF',
    stack: 'Python + Gunicorn + mysqlclient',
    cohort: 'dynamic',
    db: 'mysql',
    rampRps: 271.9,
    rampP50Ms: 1379.13,
    rampP99Ms: 1801.56,
    steadyP50Ms: 6.12,
    steadyP99Ms: 20.47,
    steadyRamMiB: 96.1,
    rampPeakRamMiB: 98.2,
    idleRamMiB: 85.7,
    coldStartP50Ms: 646,
    coldStartP95Ms: 802,
    imageMB: 435.1,
    equalLoad500P99Ms: null,
    equalLoad975P99Ms: null,
    note: 'Saturates early under DRF serializer overhead on 1 vCPU.',
  },
  {
    id: 'laravel-php',
    name: 'Laravel 13 PHP',
    stack: 'PHP 8.5 + Octane / FrankenPHP',
    cohort: 'dynamic',
    db: 'mysql',
    rampRps: 166.5,
    rampP50Ms: 481.13,
    rampP99Ms: 760.46,
    steadyP50Ms: 11.03,
    steadyP99Ms: 24.33,
    steadyRamMiB: 117.4,
    rampPeakRamMiB: 197.6,
    idleRamMiB: 105.1,
    coldStartP50Ms: 610,
    coldStartP95Ms: 709,
    imageMB: 712.4,
    equalLoad500P99Ms: null,
    equalLoad975P99Ms: null,
    note: 'Read-only ramp on MySQL 8.4 with one vCPU.',
  },
];

export const ENTERPRISE_SLO_SERIES: readonly EnterpriseSloSeries[] = [
  {
    id: 'netscript-default',
    name: 'NetScript v0.0.11-canary.2 (Default)',
    subtitle: 'PG 18 · Redis sidecar only',
    variant: 'default',
    imageMB: 230.09,
    sidecars: 1,
    sidecarNames: 'Redis 7',
    coldStartP50Ms: 1992.5,
    idleRamMiB: 295.04,
    scaling2v: 2.714,
    scaling4v: 3.714,
    coreSlos: [
      {
        vcpu: 1,
        sloRps: 175,
        nextFailRps: 200,
        nextFailP99Ms: 148.99,
        winP50Ms: 3.66,
        winP99Ms: 70.30,
        peakWholeRamMiB: 532.08,
      },
      {
        vcpu: 2,
        sloRps: 475,
        nextFailRps: 500,
        nextFailP99Ms: 100.59,
        winP50Ms: 3.62,
        winP99Ms: 71.69,
        peakWholeRamMiB: 596.03,
      },
      {
        vcpu: 4,
        sloRps: 650,
        nextFailRps: 675,
        nextFailP99Ms: 139.55,
        winP50Ms: 3.68,
        winP99Ms: 80.72,
        peakWholeRamMiB: 657.48,
      },
    ],
  },
  {
    id: 'netscript-optin',
    name: 'NetScript v0.0.11-canary.2 (Opt-In)',
    subtitle: 'AUTH_CACHE=1 + SINGLEFLIGHT=1',
    variant: 'optin',
    imageMB: 230.09,
    sidecars: 1,
    sidecarNames: 'Redis 7',
    coldStartP50Ms: 1992.5,
    idleRamMiB: 295.04,
    scaling2v: 3.500,
    scaling4v: 5.000,
    coreSlos: [
      {
        vcpu: 1,
        sloRps: 150,
        nextFailRps: 175,
        nextFailP99Ms: 102.95,
        winP50Ms: 3.72,
        winP99Ms: 60.31,
        peakWholeRamMiB: 523.39,
      },
      {
        vcpu: 2,
        sloRps: 525,
        nextFailRps: 550,
        nextFailP99Ms: 243.51,
        winP50Ms: 3.81,
        winP99Ms: 91.13,
        peakWholeRamMiB: 622.12,
      },
      {
        vcpu: 4,
        sloRps: 750,
        nextFailRps: 775,
        nextFailP99Ms: 120.80,
        winP50Ms: 4.01,
        winP99Ms: 71.36,
        peakWholeRamMiB: 663.73,
      },
    ],
  },
  {
    id: 'encore',
    name: 'Encore.ts v1.58.10',
    subtitle: 'PG 18 · Redis + Temporal sidecars',
    variant: 'encore',
    imageMB: 700.98,
    sidecars: 2,
    sidecarNames: 'Redis 7 + Temporal',
    coldStartP50Ms: 2843.5,
    idleRamMiB: 429.58,
    scaling2v: 2.200,
    scaling4v: 3.600,
    coreSlos: [
      {
        vcpu: 1,
        sloRps: 125,
        nextFailRps: 150,
        nextFailP99Ms: 207.44,
        winP50Ms: 6.14,
        winP99Ms: 69.32,
        peakWholeRamMiB: 499.86,
      },
      {
        vcpu: 2,
        sloRps: 275,
        nextFailRps: 300,
        nextFailP99Ms: 109.59,
        winP50Ms: 5.93,
        winP99Ms: 62.42,
        peakWholeRamMiB: 532.35,
      },
      {
        vcpu: 4,
        sloRps: 450,
        nextFailRps: 475,
        nextFailP99Ms: 137.62,
        winP50Ms: 7.38,
        winP99Ms: 74.43,
        peakWholeRamMiB: 551.87,
      },
    ],
  },
  {
    id: 'netscript-v010',
    name: 'NetScript v0.0.10 (Archive)',
    subtitle: 'Prior baseline before canary.2',
    variant: 'baseline',
    imageMB: 230.06,
    sidecars: 1,
    sidecarNames: 'Redis 7',
    coldStartP50Ms: 2130.0,
    idleRamMiB: 234.52,
    scaling2v: 2.750,
    scaling4v: 4.000,
    coreSlos: [
      {
        vcpu: 1,
        sloRps: 100,
        nextFailRps: 125,
        nextFailP99Ms: 117.84,
        winP50Ms: 5.09,
        winP99Ms: 69.05,
        peakWholeRamMiB: 404.96,
      },
      {
        vcpu: 2,
        sloRps: 275,
        nextFailRps: 300,
        nextFailP99Ms: 103.25,
        winP50Ms: 4.50,
        winP99Ms: 46.19,
        peakWholeRamMiB: 466.67,
      },
      {
        vcpu: 4,
        sloRps: 400,
        nextFailRps: 425,
        nextFailP99Ms: 168.55,
        winP50Ms: 2.86,
        winP99Ms: 28.85,
        peakWholeRamMiB: 514.89,
      },
    ],
  },
  {
    id: 'laravel-rust',
    name: 'Laravel for Rust 0.1.4',
    subtitle: 'Native Rust · PG 18 + Redis',
    variant: 'rust',
    imageMB: 152.09,
    sidecars: 1,
    sidecarNames: 'Redis 7',
    coldStartP50Ms: 1436.5,
    idleRamMiB: 34.18,
    scaling2v: 1.805,
    scaling4v: 2.000,
    coreSlos: [
      {
        vcpu: 1,
        sloRps: 1025,
        nextFailRps: 1050,
        nextFailP99Ms: 112.67,
        winP50Ms: 2.66,
        winP99Ms: 39.31,
        peakWholeRamMiB: 197.96,
      },
      {
        vcpu: 2,
        sloRps: 1850,
        nextFailRps: 1875,
        nextFailP99Ms: 163.80,
        winP50Ms: 4.52,
        winP99Ms: 87.95,
        peakWholeRamMiB: 313.05,
      },
      {
        vcpu: 4,
        sloRps: 2050,
        nextFailRps: 2075,
        nextFailP99Ms: 178.16,
        winP50Ms: 3.79,
        winP99Ms: 73.80,
        peakWholeRamMiB: 347.66,
      },
    ],
  },
];

export const RELEASE_LEAP_DELTAS: readonly LeapDeltaRow[] = [
  {
    id: 'ent-1v',
    label: 'Enterprise PG18 (1 vCPU SLO)',
    track: 'Phase E',
    unit: 'RPS',
    v010: 100,
    v011Default: 175,
    v011OptIn: 150,
    optInLabel: 'AUTH_CACHE+SINGLEFLIGHT',
    deltaPct: '+75.0%',
    optInDeltaPct: '+50.0%',
  },
  {
    id: 'ent-2v',
    label: 'Enterprise PG18 (2 vCPU SLO)',
    track: 'Phase E',
    unit: 'RPS',
    v010: 275,
    v011Default: 475,
    v011OptIn: 525,
    optInLabel: 'AUTH_CACHE+SINGLEFLIGHT',
    deltaPct: '+72.7%',
    optInDeltaPct: '+90.9%',
  },
  {
    id: 'ent-4v',
    label: 'Enterprise PG18 (4 vCPU SLO)',
    track: 'Phase E',
    unit: 'RPS',
    v010: 400,
    v011Default: 650,
    v011OptIn: 750,
    optInLabel: 'AUTH_CACHE+SINGLEFLIGHT',
    deltaPct: '+62.5%',
    optInDeltaPct: '+87.5%',
  },
  {
    id: 's1-ssr',
    label: 'S1 Fresh SSR Throughput',
    track: 'Wave F2',
    unit: 'RPS',
    v010: 476.51,
    v011Default: 685.50,
    deltaPct: '+43.9%',
  },
  {
    id: 's2-bff',
    label: 'S2 In-Process BFF (Uncached)',
    track: 'Wave F2',
    unit: 'RPS',
    v010: 479.46,
    v011Default: 1310.61,
    deltaPct: '+173.4%',
  },
  {
    id: 's8-auth',
    label: 'S8 Protected RBAC Auth',
    track: 'Wave F2',
    unit: 'RPS',
    v010: 3286.07,
    v011Default: 7817.59,
    v011OptIn: 18961.67,
    optInLabel: 'AUTH_CACHE=1',
    deltaPct: '+137.9%',
    optInDeltaPct: '+477.0%',
  },
  {
    id: 's6-hmac',
    label: 'S6 HMAC Webhook Ingress',
    track: 'Wave F3',
    unit: 'RPS',
    v010: 6534.82,
    v011Default: 12704.43,
    deltaPct: '+94.4%',
  },
  {
    id: 's9-page',
    label: 'S9 PG 18 50-Row Page Query',
    track: 'Wave F1',
    unit: 'RPS',
    v010: 1755.14,
    v011Default: 1641.51,
    v011OptIn: 3448.65,
    optInLabel: 'ORM_MODE=pg-fast',
    deltaPct: '-6.5% (Prisma)',
    optInDeltaPct: '+96.5% (pg-fast)',
  },
  {
    id: 's10-val',
    label: 'S10 Schema Validation (200 B)',
    track: 'Wave F3',
    unit: 'RPS',
    v010: 16925.78,
    v011Default: 22922.64,
    v011OptIn: 25525.05,
    optInLabel: 'TypeBox',
    deltaPct: '+35.4%',
    optInDeltaPct: '+50.8%',
  },
];

export const SUBSYSTEM_PANELS: readonly SubsystemTrackPanel[] = [
  {
    id: 's1',
    badge: 'Wave F2 · S1',
    title: 'Full-Stack SSR, Streaming & Hydration',
    summary:
      'v0.0.11 Fresh 2 baseline hit 685.5 RPS (6.59x Next.js 16); converged Fresh 3 on next reaches 1,020.4 RPS (9.8x Next.js 16) with 1.10 ms TTFC and 176.6 MB image.',
    metricLabel: 'SSR Load (c=16)',
    unit: 'RPS',
    higherIsBetter: true,
    peers: [
      {
        stack: 'laravel-rust-s1',
        primaryValue: 10319.91,
        secondaryLabel: 'p50 1.51 ms · CS 181 ms · LH 100',
        ramMiB: 7.55,
        imageMB: 103.42,
      },
      {
        stack: 'rails-s1',
        primaryValue: 2072.11,
        secondaryLabel: 'p50 6.79 ms · CS 1,805 ms · LH 100',
        ramMiB: 175.50,
        imageMB: 563.13,
      },
      {
        stack: 'dotnet-blazor-s1',
        primaryValue: 1224.70,
        secondaryLabel: 'p50 11.51 ms · CS 624 ms · BP 61',
        ramMiB: 67.39,
        imageMB: 224.16,
      },
      {
        stack: 'netscript-s1 (v0.0.11-canary.2)',
        primaryValue: 685.50,
        secondaryLabel: 'p50 23.84 ms · CS 460 ms · SSE 17.9 ms',
        ramMiB: 210.30,
        imageMB: 443.21,
        isNetScript: true,
      },
      {
        stack: 'nextjs-s1',
        primaryValue: 104.08,
        secondaryLabel: 'p50 147.33 ms · 450 KB JS · Hyd 1.12 s',
        ramMiB: 125.80,
        imageMB: 270.06,
      },
    ],
  },
  {
    id: 's2',
    badge: 'Wave F2 · S2',
    title: '3-Hop BFF Composition & Caching',
    summary:
      'Noop OTel short-circuit + wireRpc trims pushed uncached in-process BFF +173.4%, outperforming Encore.ts and NestJS in both modes.',
    metricLabel: 'Uncached 3-Hop BFF',
    unit: 'RPS',
    higherIsBetter: true,
    peers: [
      {
        stack: 'laravel-rust-s2',
        primaryValue: 19086.22,
        secondaryLabel: 'Cached 18,725 RPS · 0.77 ms p50',
        ramMiB: 7.04,
        imageMB: 103.42,
      },
      {
        stack: 'netscript-s2 (in-process)',
        primaryValue: 1310.61,
        secondaryLabel: 'Cached 7,479.6 RPS · 10.32 ms p50',
        ramMiB: 168.60,
        imageMB: 212.26,
        isNetScript: true,
      },
      {
        stack: 'netscript-s2 (http)',
        primaryValue: 830.30,
        secondaryLabel: 'Cached 6,943.1 RPS · 16.78 ms p50',
        ramMiB: 153.90,
        imageMB: 212.26,
        isNetScript: true,
      },
      {
        stack: 'encore-s2',
        primaryValue: 627.89,
        secondaryLabel: 'Cached 5,014.4 RPS · 22.51 ms p50',
        ramMiB: 127.20,
        imageMB: 271.22,
      },
      {
        stack: 'nestjs-s2',
        primaryValue: 507.56,
        secondaryLabel: 'Cached 4,479.6 RPS · 26.53 ms p50',
        ramMiB: 144.30,
        imageMB: 237.76,
      },
    ],
  },
  {
    id: 's3',
    badge: 'Wave F3 · S3',
    title: 'Durable State Machines & Crash Recovery',
    summary:
      'Native PostgreSQL sagas deliver 8.56x higher workflow throughput and 4.33x faster kill-9 crash recovery than Encore + Temporal.',
    metricLabel: 'Workflows / sec',
    unit: 'wf/s',
    higherIsBetter: true,
    peers: [
      {
        stack: 'laravel-rust-s3 (PG18)',
        primaryValue: 2680.51,
        secondaryLabel: 'Kill-9: 131 ms · 25/25 comp 0 leaks',
        ramMiB: 85.44,
        imageMB: 585.00,
      },
      {
        stack: 'nestjs-s3 (BullMQ+PG)',
        primaryValue: 725.95,
        secondaryLabel: 'Kill-9: 2,118 ms · 0 leaks',
        ramMiB: 152.98,
        imageMB: 774.52,
      },
      {
        stack: 'netscript-s3-postgres',
        primaryValue: 285.85,
        secondaryLabel: 'Kill-9: 432 ms · 0 Temporal sidecars',
        ramMiB: 205.71,
        imageMB: 740.07,
        isNetScript: true,
      },
      {
        stack: 'netscript-s3-kv (0 sidecar)',
        primaryValue: 146.77,
        secondaryLabel: 'Kill-9: 452 ms · Zero external DB/broker',
        ramMiB: 143.60,
        imageMB: 266.22,
        isNetScript: true,
      },
      {
        stack: 'encore-s3 (Temporal+PG)',
        primaryValue: 33.38,
        secondaryLabel: 'Kill-9: 1,871 ms · 1,134 MB whole img',
        ramMiB: 407.79,
        imageMB: 1134.32,
      },
    ],
  },
  {
    id: 's4',
    badge: 'Wave F1 · S4',
    title: 'Event Queues, Poison DLQ & Chaos Recovery',
    summary:
      'Redis and Garnet queue modes cut @2000 ingest p99 by 7.4x (3.20 ms) while zero-sidecar Deno KV preserves strict DLQ and kill-9 durability.',
    metricLabel: 'Work=0 Drain RPS',
    unit: 'jobs/s',
    higherIsBetter: true,
    peers: [
      {
        stack: 'encore-s4-redis',
        primaryValue: 5153.92,
        secondaryLabel: '1,998 ingest (10.7 ms p99) · 0 lost',
        ramMiB: 88.61,
        imageMB: 316.65,
      },
      {
        stack: 'laravel-rust-s4-redis',
        primaryValue: 4499.84,
        secondaryLabel: '1,999 ingest (2.4 ms p99) · 31 MiB',
        ramMiB: 31.12,
        imageMB: 153.20,
      },
      {
        stack: 'netscript-s4-redis',
        primaryValue: 2233.01,
        secondaryLabel: '1,999 ingest (3.2 ms p99) · beats BullMQ',
        ramMiB: 175.10,
        imageMB: 288.50,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s4-redis (BullMQ)',
        primaryValue: 2186.06,
        secondaryLabel: '1,998 ingest (22.6 ms p99) · 0 lost',
        ramMiB: 167.59,
        imageMB: 317.45,
      },
      {
        stack: 'netscript-s4-garnet',
        primaryValue: 1663.24,
        secondaryLabel: '1,998 ingest (4.8 ms p99) · RESP3',
        ramMiB: 276.20,
        imageMB: 504.70,
        isNetScript: true,
      },
      {
        stack: 'netscript-s4-deno-kv',
        primaryValue: 237.66,
        secondaryLabel: '499 ingest (50 ms p99) · 0 sidecars',
        ramMiB: 261.50,
        imageMB: 248.93,
        isNetScript: true,
      },
    ],
  },
  {
    id: 's5',
    badge: 'Wave F1 · S5',
    title: 'Web Worker Isolate Pool & CPU Jitter',
    summary:
      'Offloading CPU kernels to NetScript Web Worker isolates cuts /up p50 jitter 36.1x (0.72 ms) and beats NestJS worker_threads on CPU and IO.',
    metricLabel: 'CPU Jobs/s (2M FNV-1a)',
    unit: 'jobs/s',
    higherIsBetter: true,
    peers: [
      {
        stack: 'laravel-rust-s5',
        primaryValue: 419.80,
        secondaryLabel: '/up jitter 2.17/4.17 ms · IO128 9,675',
        ramMiB: 13.75,
        imageMB: 113.63,
      },
      {
        stack: 'go-worker-s5',
        primaryValue: 379.22,
        secondaryLabel: '/up jitter spikes to 137/722 ms under CPU',
        ramMiB: 13.50,
        imageMB: 14.41,
      },
      {
        stack: 'dotnet-worker-s5',
        primaryValue: 362.64,
        secondaryLabel: '/up jitter 5.92/20.64 ms · IO128 9,671',
        ramMiB: 33.15,
        imageMB: 224.12,
      },
      {
        stack: 'netscript-s5-worker-pool',
        primaryValue: 331.97,
        secondaryLabel: '/up jitter 0.72/5.72 ms · IO128 8,793',
        ramMiB: 178.80,
        imageMB: 212.72,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s5-worker-pool',
        primaryValue: 292.67,
        secondaryLabel: '/up jitter 2.90/16.68 ms · IO128 5,156',
        ramMiB: 189.00,
        imageMB: 277.88,
      },
      {
        stack: 'java-worker-s5',
        primaryValue: 168.20,
        secondaryLabel: 'Idle /up 42.86 ms · ZGC heap 285 MiB',
        ramMiB: 284.90,
        imageMB: 319.82,
      },
    ],
  },
  {
    id: 's6',
    badge: 'Wave F3 · S6',
    title: 'HMAC Webhooks, Watchers & Singleton Cron',
    summary:
      'Hoisting HMAC CryptoKey verification lifted webhook throughput +94.4% to 12,704 RPS — within 5.1% of compiled Rust.',
    metricLabel: 'HMAC Webhook RPS (c=16)',
    unit: 'RPS',
    higherIsBetter: true,
    peers: [
      {
        stack: 'laravel-rust-s6 (Redis Lua)',
        primaryValue: 13389.05,
        secondaryLabel: 'p50 1.08 ms · Watcher 81 ms · 0 cron dups',
        ramMiB: 26.42,
        imageMB: 150.72,
      },
      {
        stack: 'netscript-s6 (v0.0.11-canary.2)',
        primaryValue: 12704.43,
        secondaryLabel: 'p50 1.00 ms · Watcher 38 ms · 0 cron dups',
        ramMiB: 178.84,
        imageMB: 268.53,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s6 (Redis NX)',
        primaryValue: 3358.43,
        secondaryLabel: 'p50 3.65 ms · Watcher 27 ms · 0 cron dups',
        ramMiB: 195.74,
        imageMB: 300.67,
      },
      {
        stack: 'encore-s6 (Redis NX)',
        primaryValue: 375.35,
        secondaryLabel: 'p50 43.58 ms · Watcher 27 ms · 0 cron dups',
        ramMiB: 95.12,
        imageMB: 564.99,
      },
    ],
  },
  {
    id: 's7',
    badge: 'Wave F1 · S7',
    title: 'SSE Streaming Fan-Out (2,500 Clients)',
    summary:
      'Zero missed events across 36,000 frames with 2 ms live token revocation and 2.33x tighter p99 tail latency than Laravel Rust at 2.5k writers.',
    metricLabel: '2.5k Subscribers Throughput',
    unit: 'ev/s',
    higherIsBetter: true,
    peers: [
      {
        stack: 'laravel-rust-s7',
        primaryValue: 43444.90,
        secondaryLabel: 'p99 364.16 ms · 73.5 MiB RSS · 1 ms revoke',
        ramMiB: 82.07,
        imageMB: 153.20,
      },
      {
        stack: 'netscript-s7 (0 sidecar)',
        primaryValue: 37340.28,
        secondaryLabel: 'p99 156.09 ms · 248.8 MiB RSS · 2 ms revoke',
        ramMiB: 263.30,
        imageMB: 212.82,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s7',
        primaryValue: 37272.56,
        secondaryLabel: 'p99 145.09 ms · 121.8 MiB RSS · 2 ms revoke',
        ramMiB: 142.87,
        imageMB: 317.45,
      },
      {
        stack: 'encore-s7',
        primaryValue: 19013.07,
        secondaryLabel: 'p99 138.83 ms · 155.5 MiB RSS · 5 ms revoke',
        ramMiB: 174.23,
        imageMB: 316.65,
      },
    ],
  },
  {
    id: 's8',
    badge: 'Wave F2 · S8',
    title: 'RBAC & Verified-Token Auth Seam',
    summary:
      'Default auth jumped 2.38x (7,818 RPS) and public routes hit 30,657 RPS. Opt-in AUTH_CACHE=1 reaches 18,962 RPS (+52.9% ahead of Encore) with 1.56 ms revocation.',
    metricLabel: 'Protected Valid RPS',
    unit: 'RPS',
    higherIsBetter: true,
    optInCallout:
      'AUTH_CACHE=1 cuts per-request auth overhead to 220 us while keeping 1.56 ms live revocation.',
    peers: [
      {
        stack: 'laravel-rust-s8',
        primaryValue: 24436.99,
        secondaryLabel: '60 us auth · 0.42 ms revoke · 98.1% ret',
        ramMiB: 6.52,
        imageMB: 103.42,
      },
      {
        stack: 'netscript-s8 (AUTH_CACHE=1)',
        primaryValue: 18961.67,
        secondaryLabel: '220 us auth · 1.56 ms revoke · 68.0% ret',
        ramMiB: 146.10,
        imageMB: 211.84,
        isNetScript: true,
        isOptIn: true,
      },
      {
        stack: 'encore-s8 (Rust runtime)',
        primaryValue: 12401.63,
        secondaryLabel: '360 us auth · 1.32 ms revoke · 68.1% ret',
        ramMiB: 106.80,
        imageMB: 271.22,
      },
      {
        stack: 'netscript-s8 (Default)',
        primaryValue: 7817.59,
        secondaryLabel: '1,170 us auth · 1.22 ms revoke · 30.7k pub',
        ramMiB: 142.60,
        imageMB: 211.84,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s8',
        primaryValue: 6373.91,
        secondaryLabel: 'p50 1.93 ms · 5,260 public RPS',
        ramMiB: 107.30,
        imageMB: 237.76,
      },
    ],
  },
  {
    id: 's9',
    badge: 'Wave F1 · S9',
    title: 'PG 18 & MySQL ORM Hot Path (50-Row Join Page)',
    summary:
      'Default Prisma 7 beats Encore SQLDatabase (2.84x) and NestJS TypeORM (1.97x) on PG reads; opt-in @netscript/database/pg-fast doubles page throughput (3,449 RPS) and multiplies bulk writes 9.01x.',
    metricLabel: 'PG 18 50-Row Join Page',
    unit: 'RPS',
    higherIsBetter: true,
    optInCallout:
      'Bulk 100-row insert: Prisma 93.3 RPS vs raw-pg 944.3 vs opt-in pg-fast 840.8 (84,080 rows/s).',
    peers: [
      {
        stack: 'laravel-rust-s9 (SQLx PG)',
        primaryValue: 4390.79,
        secondaryLabel: 'pk 16.1k · bulk 844 · lock 1,982',
        ramMiB: 168.30,
        imageMB: 587.48,
      },
      {
        stack: 'netscript-s9 (pg-fast opt-in)',
        primaryValue: 3448.65,
        secondaryLabel: 'pk 10.1k · bulk 841 · lock 1,414',
        ramMiB: 292.60,
        imageMB: 787.64,
        isNetScript: true,
        isOptIn: true,
      },
      {
        stack: 'netscript-s9 (raw-pg)',
        primaryValue: 2870.39,
        secondaryLabel: 'pk 9.9k · bulk 944 · lock 1,499',
        ramMiB: 289.20,
        imageMB: 787.64,
        isNetScript: true,
      },
      {
        stack: 'netscript-s9 (Prisma PG Def)',
        primaryValue: 1641.51,
        secondaryLabel: 'pk 7.1k · bulk 93 · lock 868',
        ramMiB: 265.79,
        imageMB: 787.64,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s9 (TypeORM PG)',
        primaryValue: 831.72,
        secondaryLabel: 'pk 1.5k · bulk 478 · lock 916',
        ramMiB: 303.30,
        imageMB: 751.73,
      },
      {
        stack: 'encore-s9 (SQLDatabase PG)',
        primaryValue: 577.23,
        secondaryLabel: 'pk 5.0k · bulk 987 · lock 994',
        ramMiB: 292.79,
        imageMB: 750.93,
      },
    ],
  },
  {
    id: 's10',
    badge: 'Wave F3 · S10/S11',
    title: 'Payload Validation & OTLP Export Tax',
    summary:
      'Default Zod 4 leads Laravel Rust on 200 B validation (22,923 vs 18,480 RPS, OTEL OFF & ON). Opt-in @netscript/contracts/typebox leads at 200 B, 10 KB, and 100 KB.',
    metricLabel: '10 KB Validation (OTEL=0)',
    unit: 'RPS',
    higherIsBetter: true,
    optInCallout:
      '200 B OTEL=0: TypeBox 25,525 · Default Zod 4 22,923 · Laravel Rust 18,480 · Encore 10,323 · NestJS 3,789.',
    peers: [
      {
        stack: 'netscript-s10 (TypeBox opt-in)',
        primaryValue: 9455.08,
        secondaryLabel: '200B: 25,525 · 100KB: 1,796 · OTEL1: 9,074',
        ramMiB: 111.70,
        imageMB: 228.29,
        isNetScript: true,
        isOptIn: true,
      },
      {
        stack: 'laravel-rust-s10',
        primaryValue: 8349.21,
        secondaryLabel: '200B: 18,480 · 100KB: 1,623 · OTEL1: 8,044',
        ramMiB: 11.97,
        imageMB: 111.15,
      },
      {
        stack: 'netscript-s10 (Zod 4 Def)',
        primaryValue: 7870.34,
        secondaryLabel: '200B: 22,923 · 100KB: 1,146 · OTEL1: 7,312',
        ramMiB: 145.40,
        imageMB: 228.29,
        isNetScript: true,
      },
      {
        stack: 'nestjs-s10 (class-validator)',
        primaryValue: 2623.43,
        secondaryLabel: '200B: 3,789 · 100KB: 776 · OTEL1: 2,260',
        ramMiB: 151.90,
        imageMB: 261.10,
      },
      {
        stack: 'encore-s10 (Rust N-API)',
        primaryValue: 843.13,
        secondaryLabel: '200B: 10,323 · 100KB: 91 · OTEL1: 669',
        ramMiB: 1096.70,
        imageMB: 525.42,
      },
    ],
  },
];

export const S11_OTEL_TAX_ROWS: readonly S11OtelTaxRow[] = [
  {
    id: 'netscript-typebox',
    name: 'NetScript v0.0.11-canary.2 (TypeBox opt-in)',
    off200Rps: 25525.05,
    off10kRps: 9455.08,
    off100kRps: 1795.65,
    on200Rps: 18023.02,
    on10kRps: 9073.74,
    on100kRps: 1463.04,
    delta10kPct: -4.03,
    ramOffMiB: 111.70,
    ramOnMiB: 176.50,
  },
  {
    id: 'netscript-zod',
    name: 'NetScript v0.0.11-canary.2 (Zod 4 default)',
    off200Rps: 22922.64,
    off10kRps: 7870.34,
    off100kRps: 1145.94,
    on200Rps: 18045.44,
    on10kRps: 7312.06,
    on100kRps: 1263.16,
    delta10kPct: -7.09,
    ramOffMiB: 145.40,
    ramOnMiB: 169.70,
  },
  {
    id: 'laravel-rust',
    name: 'Laravel for Rust 0.1.4',
    off200Rps: 18479.60,
    off10kRps: 8349.21,
    off100kRps: 1622.93,
    on200Rps: 16989.74,
    on10kRps: 8044.35,
    on100kRps: 1507.24,
    delta10kPct: -3.65,
    ramOffMiB: 11.97,
    ramOnMiB: 15.32,
  },
  {
    id: 'nestjs',
    name: 'NestJS 11 (class-validator)',
    off200Rps: 3789.39,
    off10kRps: 2623.43,
    off100kRps: 775.52,
    on200Rps: 2732.36,
    on10kRps: 2260.02,
    on100kRps: 722.59,
    delta10kPct: -13.85,
    ramOffMiB: 151.90,
    ramOnMiB: 157.80,
  },
  {
    id: 'encore',
    name: 'Encore.ts v1.58.10 (Rust N-API)',
    off200Rps: 10322.64,
    off10kRps: 843.13,
    off100kRps: 91.41,
    on200Rps: 6575.61,
    on10kRps: 669.17,
    on100kRps: 68.65,
    delta10kPct: -20.63,
    ramOffMiB: 1096.70,
    ramOnMiB: 982.80,
  },
];

export const RADAR_PROFILES: readonly {
  readonly id: string;
  readonly name: string;
  readonly scores: readonly [
    number | null,
    number | null,
    number | null,
    number | null,
    number | null,
    number | null,
  ];
}[] = [
  {
    id: 'ns-optin',
    name: 'NetScript v0.0.11-canary.2 (Opt-In)',
    scores: [6.64, 6.87, 10.66, 94.89, 77.59, 100.00],
  },
  {
    id: 'ns-default',
    name: 'NetScript v0.0.11-canary.2 (Default)',
    scores: [6.64, 6.87, 10.66, 94.89, 31.99, 83.24],
  },
  {
    id: 'encore',
    name: 'Encore.ts v1.58.10',
    scores: [null, 3.29, 1.25, 2.80, 50.75, 8.92],
  },
  {
    id: 'nestjs',
    name: 'NestJS 11',
    scores: [null, 2.66, 27.08, 25.08, 26.08, 27.75],
  },
  {
    id: 'laravel-rust',
    name: 'Laravel for Rust 0.1.4',
    scores: [100.00, 100.00, 100.00, 100.00, 100.00, 88.30],
  },
];

export const RADAR_AXES = [
  'SSR (S1)',
  '3-Hop BFF (S2)',
  'Durable Sagas (S3)',
  'Webhooks (S6)',
  'RBAC Auth (S8)',
  'Validation 10KB (S10)',
] as const;

export const PARITY_MATRIX_ROWS: readonly ParityCapabilityRow[] = [
  {
    capability: 'Contract-driven OpenAPI + typed RPC / SDK',
    netscript: 'built-in',
    encore: 'built-in',
    nestjs: 'ecosystem',
    nextjs: 'manual',
    spring: 'ecosystem',
    dotnet: 'ecosystem',
    laravelRust: 'manual',
  },
  {
    capability: 'In-process service transport (zero network hop)',
    netscript: 'built-in',
    encore: 'built-in',
    nestjs: 'built-in',
    nextjs: 'manual',
    spring: 'built-in',
    dotnet: 'built-in',
    laravelRust: 'built-in',
  },
  {
    capability: 'Atomic rate limits + quota headers',
    netscript: 'built-in',
    encore: 'sidecar-redis',
    nestjs: 'ecosystem',
    nextjs: 'manual',
    spring: 'ecosystem',
    dotnet: 'built-in',
    laravelRust: 'manual',
  },
  {
    capability: 'Revocable SSE streams + resume',
    netscript: 'built-in',
    encore: 'sidecar',
    nestjs: 'manual',
    nextjs: 'manual',
    spring: 'manual',
    dotnet: 'manual',
    laravelRust: 'built-in',
  },
  {
    capability: 'Durable workflows / compensating sagas',
    netscript: 'built-in',
    encore: 'sidecar',
    nestjs: 'ecosystem',
    nextjs: 'manual',
    spring: 'ecosystem',
    dotnet: 'ecosystem',
    laravelRust: 'built-in',
  },
  {
    capability: 'HMAC webhooks, watchers & singleton cron',
    netscript: 'built-in',
    encore: 'built-in',
    nestjs: 'ecosystem',
    nextjs: 'manual',
    spring: 'built-in',
    dotnet: 'built-in',
    laravelRust: 'built-in',
  },
  {
    capability: 'Full-stack SSR / islands + UI component layer',
    netscript: 'built-in',
    encore: 'none',
    nestjs: 'none',
    nextjs: 'built-in',
    spring: 'ecosystem',
    dotnet: 'built-in',
    laravelRust: 'built-in',
  },
  {
    capability: 'Integrated local orchestration, OTel & MCP tooling',
    netscript: 'built-in',
    encore: 'built-in',
    nestjs: 'ecosystem',
    nextjs: 'ecosystem',
    spring: 'ecosystem',
    dotnet: 'built-in',
    laravelRust: 'none',
  },
];

export interface EnterpriseFootprintRow {
  readonly id: string;
  readonly name: string;
  readonly imageMB: number;
  readonly sidecars: number;
  readonly sidecarLabel: string;
  readonly idleRamMiB: number;
  readonly peak4vRamMiB: number;
  readonly coldStartP50Ms: number;
  readonly coreAppSloc: number;
  readonly totalHandSloc: number;
  readonly thirdPartyPkgs: number;
  readonly slo4vRps: number;
}

export const H1_ENTERPRISE_FOOTPRINT: readonly EnterpriseFootprintRow[] = [
  {
    id: 'netscript-optin',
    name: 'NetScript v0.0.11-canary.2 (Opt-In)',
    imageMB: 230.09,
    sidecars: 1,
    sidecarLabel: 'Redis 7',
    idleRamMiB: 295.04,
    peak4vRamMiB: 663.73,
    coldStartP50Ms: 1992.5,
    coreAppSloc: 2808,
    totalHandSloc: 3406,
    thirdPartyPkgs: 13,
    slo4vRps: 750,
  },
  {
    id: 'netscript-default',
    name: 'NetScript v0.0.11-canary.2 (Default)',
    imageMB: 230.09,
    sidecars: 1,
    sidecarLabel: 'Redis 7',
    idleRamMiB: 295.04,
    peak4vRamMiB: 657.48,
    coldStartP50Ms: 1992.5,
    coreAppSloc: 2808,
    totalHandSloc: 3406,
    thirdPartyPkgs: 13,
    slo4vRps: 650,
  },
  {
    id: 'encore',
    name: 'Encore.ts v1.58.10',
    imageMB: 700.98,
    sidecars: 2,
    sidecarLabel: 'Redis 7 + Temporal',
    idleRamMiB: 429.58,
    peak4vRamMiB: 551.87,
    coldStartP50Ms: 2843.5,
    coreAppSloc: 2593,
    totalHandSloc: 3017,
    thirdPartyPkgs: 14,
    slo4vRps: 450,
  },
  {
    id: 'laravel-rust',
    name: 'Laravel for Rust 0.1.4',
    imageMB: 152.09,
    sidecars: 1,
    sidecarLabel: 'Redis 7',
    idleRamMiB: 34.18,
    peak4vRamMiB: 347.66,
    coldStartP50Ms: 1436.5,
    coreAppSloc: 3313,
    totalHandSloc: 3582,
    thirdPartyPkgs: 16,
    slo4vRps: 2050,
  },
];

export interface PairedAiBenchRow {
  readonly id: string;
  readonly name: string;
  readonly score: string;
  readonly wallClockSec: number;
  readonly turns: number;
  readonly toolCalls: number;
  readonly docsReads: number;
  readonly uncachedPlusOutputTokens: number;
  readonly totalLoggedTokens: number;
  readonly handAuthoredSloc: number;
  readonly touchedFiles: number;
  readonly caveatNote: string;
}

export const PAIRED_AI_BENCH_ROWS: readonly PairedAiBenchRow[] = [
  {
    id: 'encore',
    name: 'Encore.ts v1.58.10',
    score: '10 / 10 (100%)',
    wallClockSec: 317.0,
    turns: 46,
    toolCalls: 74,
    docsReads: 3,
    uncachedPlusOutputTokens: 336965,
    totalLoggedTokens: 5214304,
    handAuthoredSloc: 441,
    touchedFiles: 11,
    caveatNote:
      'Required 195 lines of raw node:sqlite SQL & manual fixed-window rate-limiter queries; omitted built-in ORM.',
  },
  {
    id: 'netscript',
    name: 'NetScript v0.0.10',
    score: '10 / 10 (100%)',
    wallClockSec: 440.0,
    turns: 55,
    toolCalls: 119,
    docsReads: 12,
    uncachedPlusOutputTokens: 371946,
    totalLoggedTokens: 10433914,
    handAuthoredSloc: 956,
    touchedFiles: 17,
    caveatNote:
      'Included typed Prisma 7 SQLite, GCRA rate limiter, auto OpenAPI 3.1.1, and sibling Fresh app typecheck safety; higher cache reads from workspace layers & docs reads.',
  },
  {
    id: 'laravel-rust',
    name: 'Laravel for Rust 0.1.4',
    score: '10 / 10 (100%)',
    wallClockSec: 562.0,
    turns: 85,
    toolCalls: 158,
    docsReads: 33,
    uncachedPlusOutputTokens: 467836,
    totalLoggedTokens: 19535722,
    handAuthoredSloc: 767,
    touchedFiles: 18,
    caveatNote:
      'Required 173 lines of hand-authored openapi.rs and 33 docs reads on pre-compiled DinD dependencies.',
  },
];

export const BENCHMARK_METHODOLOGY = {
  repoSlug: 'rickylabs/laravel-framework-benchmarking-2026',
  commitSha: '8956a0abea5a55dec77768ad5c40d03fbc254448',
  hostCpu: 'AMD Ryzen 7 255 (8 physical cores / 16 threads, 4 GiB app limit)',
  proxy: 'nginx:1.27-alpine (2 vCPU pinned, gzip level 4, k6 v2.3.0 load generator)',
  coreRunCounts:
    '48 k6 runs & 17 cold-start targets (1 vCPU) · Wave F1–F3 across 57 baseline subsystem targets plus three opt-in variants · Phase E 11-feature PG 18 conformance & SLO probes (1 / 2 / 4 vCPU)',
} as const;
