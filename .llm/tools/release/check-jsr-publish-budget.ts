import { discoverWorkspaceMembers } from './publish-workspace.ts';
import { JSR_API_BASE_URL } from './config/endpoints.ts';

export interface PublishBudget {
  readonly usage: number;
  readonly limit: number;
  readonly remaining: number;
  readonly requiredAttempts: number;
  readonly reservedAttempts: number;
  readonly availableAfterReserve: number;
}

export interface PublishBudgetOptions {
  readonly scope?: string;
  readonly reserveAttempts?: number;
  readonly label?: string;
  readonly fetcher?: typeof fetch;
}

/** Read JSR's rolling scope quota and require room for one coordinated publish attempt plus any reserved pending cuts. */
export async function checkJsrPublishBudget(
  token: string,
  requiredAttempts: number,
  scopeOrOptions: string | PublishBudgetOptions = 'netscript',
  fetcherArg?: typeof fetch,
): Promise<PublishBudget> {
  const options: PublishBudgetOptions = typeof scopeOrOptions === 'string'
    ? { scope: scopeOrOptions, fetcher: fetcherArg }
    : scopeOrOptions;
  const scope = options.scope ?? 'netscript';
  const reserveAttempts = options.reserveAttempts ?? 0;
  const label = options.label ?? 'Canary';
  const fetcher = options.fetcher ?? fetch;

  if (!token.trim()) throw new Error('JSR_API_TOKEN is required to read scope publish quotas.');
  if (!Number.isInteger(requiredAttempts) || requiredAttempts <= 0) {
    throw new Error(`Required publish attempts must be a positive integer: ${requiredAttempts}`);
  }
  if (!Number.isInteger(reserveAttempts) || reserveAttempts < 0) {
    throw new Error(`Reserved publish attempts must be a non-negative integer: ${reserveAttempts}`);
  }
  const response = await fetcher(`${JSR_API_BASE_URL}/scopes/${scope}`, {
    headers: { accept: 'application/json', authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(
      `JSR publish-budget lookup failed: HTTP ${response.status} ${response.statusText}`,
    );
  }
  const body: unknown = await response.json();
  const quotas = isRecord(body) && isRecord(body.quotas) ? body.quotas : undefined;
  const usage = quotas?.publishAttemptsPerWeekUsage;
  const limit = quotas?.publishAttemptsPerWeekLimit;
  if (!Number.isInteger(usage) || !Number.isInteger(limit)) {
    throw new Error('JSR publish-budget response is missing integer usage/limit quota fields.');
  }
  const remaining = Number(limit) - Number(usage);
  const totalNeeded = requiredAttempts + reserveAttempts;
  const availableAfterReserve = remaining - reserveAttempts;
  const budget: PublishBudget = {
    usage: Number(usage),
    limit: Number(limit),
    remaining,
    requiredAttempts,
    reservedAttempts: reserveAttempts,
    availableAfterReserve,
  };
  if (remaining < totalNeeded) {
    const reserveNote = reserveAttempts > 0
      ? ` (${requiredAttempts} for this cut + ${reserveAttempts} reserved for pending concurrent cuts)`
      : '';
    throw new Error(
      `${label} refused before version minting: JSR @${scope} has ${remaining}/${limit} publish ` +
        `attempts remaining in the rolling 7-day window, but ${totalNeeded} are required${reserveNote} ` +
        'for the coordinated workspace. Wait for attempts to age out or request a quota increase.',
    );
  }
  return budget;
}

export function parseBudgetArgs(argv: readonly string[]): {
  readonly reserveAttempts: number;
  readonly scope: string;
  readonly label: string;
} {
  let reserveAttempts = 0;
  let scope = 'netscript';
  let label = 'Canary';
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--reserve-attempts') {
      const raw = argv[++index];
      if (!raw || !/^\d+$/.test(raw)) {
        throw new Error('--reserve-attempts requires a non-negative integer.');
      }
      reserveAttempts = Number(raw);
    } else if (arg === '--scope') {
      const raw = argv[++index];
      if (!raw || raw.startsWith('--')) throw new Error('--scope requires a value.');
      scope = raw;
    } else if (arg === '--label') {
      const raw = argv[++index];
      if (!raw || raw.startsWith('--')) throw new Error('--label requires a value.');
      label = raw;
    } else if (arg === '--') {
      continue;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return { reserveAttempts, scope, label };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

if (import.meta.main) {
  const token = Deno.env.get('JSR_API_TOKEN') ?? '';
  const { reserveAttempts, scope, label } = parseBudgetArgs(Deno.args);
  const requiredAttempts = (await discoverWorkspaceMembers()).length;
  const budget = await checkJsrPublishBudget(token, requiredAttempts, {
    scope,
    reserveAttempts,
    label,
  });
  const reserveSummary = reserveAttempts > 0 ? ` (+ ${reserveAttempts} reserved)` : '';
  console.log(
    `JSR publish budget PASS: ${budget.remaining}/${budget.limit} remain; ` +
      `${budget.requiredAttempts} required${reserveSummary} for this ${label.toLowerCase()}.`,
  );
}
