import { join } from '@std/path';

/**
 * What a page loads: scripts and styles after gzip, and each font file that its styles name. The
 * styles inside the page count too.
 */
export interface PageWeight {
  readonly scripts: number;
  readonly styles: number;
  readonly fonts: number;
}

/** The limits of a page in KB. A script that the page imports later does not count. */
export const PAGE_LIMITS: PageWeight = { scripts: 40, styles: 12, fonts: 80 };

/** The first page shows every part of the framework, so it has more styles than an article. */
export const LANDING_LIMITS: PageWeight = { ...PAGE_LIMITS, styles: 24 };
export const BENCHMARK_LIMITS: PageWeight = { ...PAGE_LIMITS, scripts: 60 };
/** The theme builder draws its whole page, and its styles carry the letters of five font names. */
export const BUILDER_LIMITS: PageWeight = { ...PAGE_LIMITS, styles: 20 };
export const DATA_LIMIT_KB = 20;

const REFERENCES = {
  html: /(?:href|src)="([^"]+\.(?:js|css|woff2))"|from "([^"]+\.js)"/g,
  js: /(?:from|import)\s*["']([^"']+\.js)["']/g,
  css: /url\(["']?([^"')]+\.woff2)["']?\)/g,
};

/** Follow the files of a built page. `page` is its path in `dist`, and `baseUrl` ends with `/`. */
export async function weighPage(dist: string, page: string, baseUrl: string): Promise<PageWeight> {
  const weight = { scripts: 0, styles: 0, fonts: 0 };
  const base = new URL(baseUrl).pathname;
  const seen = new Set<string>();

  async function follow(address: URL, content: string, pattern: RegExp): Promise<void> {
    for (const match of content.matchAll(pattern)) {
      const file = new URL(match[1] ?? match[2], address);
      if (seen.has(file.pathname) || !file.pathname.startsWith(base)) continue;
      seen.add(file.pathname);
      const bytes = await Deno.readFile(join(dist, file.pathname.slice(base.length)));
      if (file.pathname.endsWith('.woff2')) {
        weight.fonts += bytes.length;
        continue;
      }
      const kind = file.pathname.endsWith('.css') ? 'css' : 'js';
      weight[kind === 'css' ? 'styles' : 'scripts'] += await gzipSize(bytes);
      await follow(file, new TextDecoder().decode(bytes), REFERENCES[kind]);
    }
  }

  const html = await Deno.readTextFile(join(dist, page));
  // Inline rules travel together in the HTML response. Count them once after compression.
  const inline = Array.from(html.matchAll(/<style\b[^>]*>(.*?)<\/style>/gs), (match) => match[1])
    .join('');
  if (inline) weight.styles += await gzipSize(new TextEncoder().encode(inline));
  await follow(new URL(page, baseUrl), html, REFERENCES.html);
  return weight;
}

/** The limits of a built page. `page` is its path in `dist`. */
export function limitsOf(page: string): PageWeight {
  if (page === 'index.html') return LANDING_LIMITS;
  if (page === join('create', 'index.html')) return BUILDER_LIMITS;
  return page === join('benchmarks', 'index.html') ? BENCHMARK_LIMITS : PAGE_LIMITS;
}

/** Throw when a page loads more than its limits allow. */
export function assertPageWeight(
  page: string,
  weight: PageWeight,
  limits: PageWeight = limitsOf(page),
): void {
  for (const part of ['scripts', 'styles', 'fonts'] as const) {
    if (weight[part] <= limits[part] * 1024) continue;
    throw new Error(
      `${page} loads ${kilobytes(weight[part])} of ${part}. The limit is ${limits[part]} KB. ` +
        'Load less with the page, or load a part of it later.',
    );
  }
}

/** The size of the bytes after gzip. */
export async function gzipSize(bytes: Uint8Array<ArrayBuffer>): Promise<number> {
  const gzip = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(gzip).arrayBuffer()).byteLength;
}

/** A size for people. */
export function kilobytes(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}
