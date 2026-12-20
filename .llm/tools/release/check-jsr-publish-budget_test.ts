import { assertEquals, assertRejects } from '@std/assert';
import { checkJsrPublishBudget, parseBudgetArgs } from './check-jsr-publish-budget.ts';

const response = (usage: number, limit: number): Response =>
  Response.json({
    quotas: { publishAttemptsPerWeekUsage: usage, publishAttemptsPerWeekLimit: limit },
  });

Deno.test('publish budget admits a full coordinated workspace before minting', async () => {
  const result = await checkJsrPublishBudget(
    'token',
    31,
    'netscript',
    () => Promise.resolve(response(900, 1000)),
  );
  assertEquals(result, {
    usage: 900,
    limit: 1000,
    remaining: 100,
    requiredAttempts: 31,
    reservedAttempts: 0,
    availableAfterReserve: 100,
  });
});

Deno.test('publish budget enforces explicit pending-cut reservation across concurrent trains', async () => {
  const ok = await checkJsrPublishBudget('token', 47, {
    scope: 'netscript',
    reserveAttempts: 46,
    label: 'Preview',
    fetcher: () => Promise.resolve(response(900, 1000)),
  });
  assertEquals(ok, {
    usage: 900,
    limit: 1000,
    remaining: 100,
    requiredAttempts: 47,
    reservedAttempts: 46,
    availableAfterReserve: 54,
  });

  await assertRejects(
    () =>
      checkJsrPublishBudget('token', 47, {
        scope: 'netscript',
        reserveAttempts: 46,
        label: 'Preview',
        fetcher: () => Promise.resolve(response(920, 1000)),
      }),
    Error,
    'Preview refused before version minting: JSR @netscript has 80/1000 publish attempts remaining in the rolling 7-day window, but 93 are required (47 for this cut + 46 reserved for pending concurrent cuts)',
  );
});

Deno.test('publish budget fails clearly when remaining attempts cannot cover the workspace', async () => {
  await assertRejects(
    () =>
      checkJsrPublishBudget('token', 31, 'netscript', () => Promise.resolve(response(975, 1000))),
    Error,
    'Canary refused before version minting',
  );
});

Deno.test('publish budget fails closed on unauthenticated or malformed quota data', async () => {
  await assertRejects(() => checkJsrPublishBudget('', 31), Error, 'JSR_API_TOKEN is required');
  await assertRejects(
    () => checkJsrPublishBudget('token', 31, 'netscript', () => Promise.resolve(Response.json({}))),
    Error,
    'missing integer usage/limit',
  );
  assertEquals(parseBudgetArgs(['--reserve-attempts', '46', '--label', 'Preview']), {
    reserveAttempts: 46,
    scope: 'netscript',
    label: 'Preview',
  });
});
