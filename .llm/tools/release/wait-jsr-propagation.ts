#!/usr/bin/env -S deno run --frozen --allow-read --allow-net=jsr.io
/**
 * Active JSR CDN propagation waiter for post-publish E2E validation.
 *
 * Deno resolves package versions through each package's mutable `meta.json`
 * (`https://jsr.io/<pkg>/meta.json`), which JSR caches at the CDN edge longer
 * than immutable `<version>_meta.json` manifests. This utility polls `meta.json`
 * across EVERY publishable workspace member until all of them advertise the
 * exact published version, then applies a brief settle pause before returning.
 */
import { JSR_REGISTRY_BASE_URL } from './config/endpoints.ts';
import { discoverWorkspaceMembers } from './publish-workspace.ts';

export interface WaitJsrPropagationOptions {
  readonly packageNames: readonly string[];
  readonly version: string;
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
  readonly settleMs?: number;
  readonly concurrency?: number;
  readonly fetcher?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly log?: (line: string) => void;
}

export interface WaitJsrPropagationResult {
  readonly version: string;
  readonly totalPackages: number;
  readonly attempts: number;
  readonly elapsedMs: number;
}

interface JsrPackageMeta {
  readonly versions?: Record<string, unknown>;
}

async function checkMemberHasVersion(
  packageName: string,
  version: string,
  fetcher: typeof fetch,
): Promise<boolean> {
  const url = `${JSR_REGISTRY_BASE_URL}/${packageName}/meta.json`;
  try {
    const response = await fetcher(url, {
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const body = (await response.json()) as JsrPackageMeta;
    return typeof body === 'object' && body !== null &&
      typeof body.versions === 'object' && body.versions !== null &&
      Object.hasOwn(body.versions, version);
  } catch {
    return false;
  }
}

export async function waitForJsrPropagation(
  options: WaitJsrPropagationOptions,
): Promise<WaitJsrPropagationResult> {
  if (options.packageNames.length === 0) {
    throw new Error('Cannot wait for JSR propagation with an empty package list.');
  }
  const version = options.version.trim();
  if (!version) {
    throw new Error('A non-empty published version is required.');
  }
  const timeoutMs = options.timeoutMs ?? 240_000;
  const intervalMs = options.intervalMs ?? 5_000;
  const settleMs = options.settleMs ?? 10_000;
  const concurrency = options.concurrency ?? 8;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`concurrency must be a positive integer, got: ${concurrency}`);
  }

  const fetcher = options.fetcher ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? ((line: string) => console.log(line));

  const start = now();
  let remaining = [...options.packageNames];
  let attempts = 0;

  while (true) {
    attempts++;
    const nextRemaining: string[] = [];
    let cursor = 0;
    const workerCount = Math.min(concurrency, remaining.length);
    const readyFlags = new Array<boolean>(remaining.length).fill(false);

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          const index = cursor++;
          if (index >= remaining.length) return;
          readyFlags[index] = await checkMemberHasVersion(remaining[index], version, fetcher);
        }
      }),
    );

    for (let i = 0; i < remaining.length; i++) {
      if (!readyFlags[i]) nextRemaining.push(remaining[i]);
    }
    remaining = nextRemaining;

    const elapsedMs = now() - start;
    if (remaining.length === 0) {
      log(
        `All ${options.packageNames.length} JSR meta.json manifests advertise ${version} after attempt ${attempts} (${elapsedMs}ms); settling ${settleMs}ms for CDN edge sync.`,
      );
      if (settleMs > 0) await sleep(settleMs);
      return {
        version,
        totalPackages: options.packageNames.length,
        attempts,
        elapsedMs: now() - start,
      };
    }

    if (elapsedMs >= timeoutMs) {
      throw new Error(
        `Timed out after ${elapsedMs}ms waiting for ${remaining.length}/${options.packageNames.length} JSR meta.json manifests to advertise ${version}: ${
          remaining.slice(0, 10).join(', ')
        }${remaining.length > 10 ? ` (+${remaining.length - 10} more)` : ''}`,
      );
    }

    log(
      `Attempt ${attempts}: ${
        options.packageNames.length - remaining.length
      }/${options.packageNames.length} JSR meta.json manifests advertise ${version} (waiting on ${remaining.length}, e.g. ${
        remaining[0]
      }); retrying in ${intervalMs}ms...`,
    );
    await sleep(intervalMs);
  }
}

if (import.meta.main) {
  let version = '';
  let timeoutSeconds = 240;
  let intervalSeconds = 5;
  let settleSeconds = 10;
  let concurrency = 8;

  for (let i = 0; i < Deno.args.length; i++) {
    const arg = Deno.args[i];
    if (arg === '--version') version = Deno.args[++i] ?? '';
    else if (arg === '--timeout-seconds') timeoutSeconds = Number(Deno.args[++i] ?? '240');
    else if (arg === '--interval-seconds') intervalSeconds = Number(Deno.args[++i] ?? '5');
    else if (arg === '--settle-seconds') settleSeconds = Number(Deno.args[++i] ?? '10');
    else if (arg === '--concurrency') concurrency = Number(Deno.args[++i] ?? '8');
    else if (arg === '--') continue;
    else throw new Error(`Unexpected argument: ${arg}`);
  }

  const members = await discoverWorkspaceMembers();
  await waitForJsrPropagation({
    packageNames: members.map((member) => member.name),
    version,
    timeoutMs: timeoutSeconds * 1000,
    intervalMs: intervalSeconds * 1000,
    settleMs: settleSeconds * 1000,
    concurrency,
  });
}
