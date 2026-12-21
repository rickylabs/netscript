/** Browser acceptance probe for the generated canonical app reference. */

import { selectBrowserExecutable } from '../service-client-browser-probe.ts';
import { generatedAppHomeUrlsFromAppHost, readPinnedAppPort } from '../generated-app-endpoint.ts';

export interface BrowserViewport {
  readonly name: 'desktop' | 'mobile';
  readonly width: number;
  readonly height: number;
}

export interface ReferenceExpectation {
  readonly path: string;
  readonly markers: readonly string[];
  /** Seeded data must appear in rendered cells/fields, not only hydration scripts. */
  readonly seededRecord?: string;
  /** Every value must occur in a visible table/detail cell, not a script or heading. */
  readonly seededFields?: readonly string[];
  /** Column whose seeded row must show a localized date. */
  readonly seededDateColumn?: string;
}

export interface ProbeAppReferenceOptions {
  readonly resolveLiveUrls?: (appHost: string, appName: string) => Promise<string[]>;
  readonly render?: (url: string, viewport: BrowserViewport) => Promise<string>;
  readonly log?: (message: string) => void;
}

export const REFERENCE_VIEWPORTS: readonly BrowserViewport[] = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
];

export const REFERENCE_EXPECTATIONS: readonly ReferenceExpectation[] = [
  {
    path: '/',
    markers: ['href="/design"', 'href="/design/composition"'],
    seededRecord: 'Seed User',
  },
  {
    path: '/records',
    markers: ['Records'],
    seededRecord: 'Seed User',
    seededFields: ['Active', 'Archived'],
    seededDateColumn: 'Created',
  },
  {
    path: '/design/composition',
    markers: ['Composition', 'L0'],
  },
  {
    path: '/examples/users',
    markers: ['Users', 'Service records', 'Validate a note', 'Users summary'],
    seededRecord: 'Seed User',
  },
  {
    path: '/people',
    markers: ['People', 'Service records', 'People summary'],
  },
];

function cellText(markup: string): string {
  return markup.replace(/<[^>]*>/g, '').trim();
}

function hasSeededDate(markup: string, record: string, column: string): boolean {
  for (const [table] of markup.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)];
    const index = headers.findIndex((header) => cellText(header[1]) === column);
    if (index === -1) continue;
    for (const [row] of table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) =>
        cellText(cell[1])
      );
      // Intl.DateTimeFormat varies by locale. Require separated numeric date parts
      // in the seed's own cell, excluding empty values and the invalid-date dash.
      if (cells.includes(record) && /\p{Nd}\P{Nd}+\p{Nd}/u.test(cells[index] ?? '')) return true;
    }
  }
  return false;
}

/** Assert semantic markers in browser-rendered DOM without depending on terminal or color output. */
export function assertReferenceDom(
  dom: string,
  expectation: ReferenceExpectation,
  viewport: BrowserViewport,
): void {
  const markup = dom.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  if (expectation.seededRecord) {
    const fields = [...markup.matchAll(/<(td|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
    for (const value of [expectation.seededRecord, ...(expectation.seededFields ?? [])]) {
      if (!fields.some((field) => cellText(field[2]).includes(value))) {
        throw new Error(
          `${viewport.name} reference probe ${expectation.path} did not render seeded record field ${value}`,
        );
      }
    }
    const column = expectation.seededDateColumn;
    if (column && !hasSeededDate(markup, expectation.seededRecord, column)) {
      throw new Error(
        `${viewport.name} reference probe ${expectation.path} did not render a seeded date under ${column}`,
      );
    }
  }
  for (const marker of expectation.markers) {
    if (!markup.includes(marker)) {
      throw new Error(
        `${viewport.name} reference probe ${expectation.path} did not render ${marker}`,
      );
    }
  }
}

/** Render the canonical scaffold and generated resource references in a real headless browser. */
export async function probeAppReference(
  projectRoot: string,
  appName: string,
  appHost?: string,
  options: ProbeAppReferenceOptions = {},
): Promise<void> {
  const baseUrls = options.resolveLiveUrls
    ? appHost === undefined ? [] : await options.resolveLiveUrls(appHost, appName)
    : await resolveProjectAppUrls(projectRoot, appName, appHost);
  if (baseUrls.length === 0) {
    throw new Error(`No live URL resolved for generated app ${appName}.`);
  }

  const render = options.render ?? renderWithHeadlessChrome;
  const log = options.log ?? console.info;
  let lastError: unknown;
  for (const baseUrl of baseUrls) {
    try {
      for (const viewport of REFERENCE_VIEWPORTS) {
        for (const expectation of REFERENCE_EXPECTATIONS) {
          const url = new URL(expectation.path, baseUrl).toString();
          const dom = await render(url, viewport);
          assertReferenceDom(dom, expectation, viewport);
        }
        log(
          `generated app reference rendered ${REFERENCE_EXPECTATIONS.length} routes at ${viewport.name}`,
        );
      }
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function resolveProjectAppUrls(
  projectRoot: string,
  appName: string,
  appHost?: string,
): Promise<string[]> {
  const pinned = readPinnedAppPort(projectRoot, appName);
  if (pinned !== undefined) return [`http://127.0.0.1:${pinned}/`];
  return appHost === undefined ? [] : await generatedAppHomeUrlsFromAppHost(appHost, appName);
}

async function renderWithHeadlessChrome(
  url: string,
  viewport: BrowserViewport,
): Promise<string> {
  const executable = await findBrowserExecutable();
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-sandbox',
    '--disable-background-networking',
    `--window-size=${viewport.width},${viewport.height}`,
    '--virtual-time-budget=3000',
    '--dump-dom',
    url,
  ];
  const output = await new Deno.Command(executable, {
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decoder = new TextDecoder();
  const stdout = decoder.decode(output.stdout);
  const stderr = decoder.decode(output.stderr);
  if (!output.success) {
    throw new Error(
      `headless browser failed for ${url} at ${viewport.name} (exit ${output.code}): ${stderr}`,
    );
  }
  return stdout;
}

export async function findBrowserExecutable(): Promise<string> {
  return (await selectBrowserExecutable()).path;
}

if (import.meta.main) {
  const projectRoot = Deno.args[0];
  const appName = Deno.args[1];
  const appHost = Deno.args[2];
  if (!projectRoot) throw new Error('project root argument is required');
  if (!appName) throw new Error('app name argument is required');
  await probeAppReference(projectRoot, appName, appHost);
}
