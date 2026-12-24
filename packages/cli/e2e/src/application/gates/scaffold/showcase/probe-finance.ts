/**
 * Live end-to-end walkthrough of the finance starter against the running Aspire stack:
 * proves multi-provider sign-in (password -> email code -> magic link -> password),
 * invoice create/issue/pay, expense submit + self-approval refusal + saga approval + payout,
 * custom role creation/assignment/permission check, CSV import + retry + rejection report + export,
 * append-only audit log, signed local webhook delivery, and Playwright light/dark/390px check.
 */
import { fromFileUrl } from '@std/path';
import { resolveResourceUrlsFromAppHost } from '../generated-app-endpoint.ts';
import {
  assert,
  createVisitor,
  eventually,
  redirectOf,
  visibleHtml,
  type Visitor,
} from './visitor.ts';

const textOf = (html: string) =>
  visibleHtml(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

async function submitEntries(
  visitor: Visitor,
  base: string,
  path: string,
  entries: readonly (readonly [string, string])[],
): Promise<{ readonly status: number; readonly location: string | null; readonly body: string }> {
  const params = new URLSearchParams();
  for (const [k, v] of entries) params.append(k, v);
  const response = await visitor.send(path, {
    method: 'POST',
    headers: { origin: new URL(base).origin },
    body: params,
  });
  const body = await response.text();
  return {
    status: response.status,
    location: response.status === 303 ? response.headers.get('location') : null,
    body,
  };
}

async function submitRedirect(
  visitor: Visitor,
  base: string,
  path: string,
  entries: readonly (readonly [string, string])[],
  expectedLocation: string,
  label: string,
): Promise<void> {
  const res = await submitEntries(visitor, base, path, entries);
  assert(
    res.status === 303 && res.location === expectedLocation,
    `${label} failed (status=${res.status}, loc=${res.location}, expected=${expectedLocation}, body=${
      textOf(res.body).slice(0, 600)
    })`,
  );
}

/** The page that a form opens, without the name of what the form changed. */
function pageAfter(location: string | null, page: RegExp, done: string, label: string): string {
  const [path, query] = (location ?? '').split('?');
  assert(page.test(path) && query === `done=${done}`, `${label} failed (${location})`);
  return path;
}

async function signInPassword(base: string, email: string, password: string): Promise<Visitor> {
  const visitor = createVisitor(base);
  const loc = await visitor.submit('/sign-in', { intent: 'password', email, password });
  assert(loc !== null, `Password sign-in failed for ${email}`);
  const follow = await redirectOf(visitor, loc);
  const target = follow ?? loc;
  assert(
    target.startsWith('/overview') || target.startsWith('/invoices'),
    `Unexpected landing page after password sign-in for ${email}: ${target}`,
  );
  return visitor;
}

async function signOut(visitor: Visitor, base: string): Promise<void> {
  const res = await submitEntries(visitor, base, '/sign-out', []);
  assert(res.status === 303 && res.location === '/sign-in', `Sign-out failed (${res.status})`);
}

async function probeMultiProviderSignIn(base: string): Promise<Visitor> {
  // Foreign POST to /sign-in is rejected with 403 CSRF check; /inbox is loopback-only.
  const foreign = await createVisitor(base).send('/sign-in', {
    method: 'POST',
    headers: { origin: 'https://other.example' },
    body: new URLSearchParams({ intent: 'code', email: 'owner@example.com' }),
  });
  await foreign.body?.cancel();
  assert(foreign.status === 403, 'Sign-in accepted a cross-origin POST');

  const proxiedInbox = await createVisitor(base).send('/inbox', {
    headers: { 'x-forwarded-for': '203.0.113.9' },
  });
  await proxiedInbox.body?.cancel();
  assert(proxiedInbox.status === 404, 'Local inbox opened with x-forwarded-for');

  // Step 1: Password sign-in
  const v1 = await signInPassword(base, 'owner@example.com', 'acme-demo-2026');
  const overviewHtml = await v1.html('/overview');
  assert(
    overviewHtml.includes('Overview') && overviewHtml.includes('data-chart='),
    'Overview missing charts',
  );
  await signOut(v1, base);

  // Step 2: 6-digit email code sign-in
  const v2 = createVisitor(base);
  assert(
    await v2.submit('/sign-in', { intent: 'code', email: 'owner@example.com' }) === '/sign-in',
    'Email code request did not redirect to code step',
  );
  const code = /Your code is (\d{6})/.exec(await v2.html('/inbox'))?.[1];
  assert(code, 'No 6-digit sign-in code in /inbox');
  assert(
    await v2.submit('/sign-in', { intent: 'verify-code', email: 'owner@example.com', code }) ===
      '/sign-in',
    'Email code verification failed',
  );
  assert(
    await redirectOf(v2, '/sign-in') === '/overview',
    'Email code session did not reach /overview',
  );
  await signOut(v2, base);

  // Step 3: Scanner-safe magic link sign-in (GET never consumes token; POST verifies same-origin)
  const v3 = createVisitor(base);
  const magicSent = await submitEntries(v3, base, '/sign-in', [
    ['intent', 'magic'],
    ['email', 'owner@example.com'],
  ]);
  assert(
    magicSent.status === 200 && magicSent.body.includes('Check your email'),
    'Magic link request failed',
  );
  const inboxText = await v3.html('/inbox');
  const rawLink = /\/sign-in\/magic#token=([^\s&<"]+)/.exec(inboxText)?.[1];
  assert(rawLink, 'Magic link #token= missing from /inbox');
  const token = decodeURIComponent(rawLink);
  const interstitial = await v3.html('/sign-in/magic');
  assert(interstitial.includes('Complete sign-in'), 'Magic link interstitial failed to render');
  const verified = await submitEntries(v3, base, '/sign-in/magic', [['token', token]]);
  assert(
    verified.status === 303 && verified.location === '/sign-in',
    'Magic link POST verify failed',
  );
  assert(
    await redirectOf(v3, '/sign-in') === '/overview',
    'Magic link session did not reach /overview',
  );
  await signOut(v3, base);

  // Step 4: Password sign-in AGAIN proves credential account survived OTP + magic link!
  return await signInPassword(base, 'owner@example.com', 'acme-demo-2026');
}

export async function probeFinance(appHost: string, appName: string): Promise<void> {
  const [base] = await resolveResourceUrlsFromAppHost(appHost, appName);
  assert(base, 'Aspire did not publish the finance app endpoint');

  await eventually(
    () => createVisitor(base).html('/sign-in'),
    (html) => html.includes('Sign in with password') && html.includes('Send magic link'),
    'The finance sign-in page did not render',
  );

  // Wait for background workers (and their Garnet/streams dependencies) to reach ready state.
  for (const bg of ['workers', 'sagas']) {
    await eventually(
      async () => {
        const urls = await resolveResourceUrlsFromAppHost(appHost, bg);
        if (!urls[0]) return false;
        const res = await fetch(new URL('/health', urls[0]), {
          signal: AbortSignal.timeout(3_000),
        });
        if (!res.ok) {
          await res.body?.cancel();
          return false;
        }
        const body = await res.json().catch(() => null);
        return body?.state === 'ready' && body?.registryReady === true &&
          body?.dependencyReady === true;
      },
      (ready) => ready === true,
      `Background resource "${bg}" did not become ready`,
    );
  }

  // Anonymous users are redirected from all 8 protected routes.
  for (
    const path of [
      '/overview',
      '/invoices',
      '/expenses',
      '/payments',
      '/imports',
      '/audit',
      '/team',
      '/webhooks',
    ]
  ) {
    const loc = await redirectOf(createVisitor(base), path);
    assert(
      loc === `/sign-in?${new URLSearchParams({ next: path })}`,
      `Anonymous request to ${path} redirected to ${loc}`,
    );
  }

  // 1. Multi-provider sign-in continuity
  const owner = await probeMultiProviderSignIn(base);

  // 2. Invoice create -> issue -> pay
  const draftLoc = await owner.submit('/invoices/new', {
    customerName: 'Beacon Robotics',
    customerEmail: 'ap@beacon.example',
    currency: 'USD',
    dueDate: '2026-08-01',
    description: 'E2E Advisory Retainer',
    unitPrice: '950.00',
    quantity: '1',
  });
  const invLoc = pageAfter(draftLoc, /^\/invoices\/\d+$/, 'drafted', 'Invoice create');
  assert(
    textOf(await owner.html(draftLoc!)).includes('The draft is saved'),
    'The page of a new invoice does not say that the draft is saved',
  );
  await submitRedirect(
    owner,
    base,
    invLoc,
    [['action', 'issue']],
    `${invLoc}?done=issued`,
    'Invoice issue',
  );
  const tooMuch = await submitEntries(owner, base, invLoc, [
    ['action', 'pay'],
    ['amount', '9500.00'],
    ['method', 'card'],
    ['reference', 'E2E-TOO-MUCH'],
  ]);
  assert(
    tooMuch.location === null &&
      textOf(tooMuch.body).includes('The payment was not recorded') &&
      textOf(tooMuch.body).includes('The amount is more than the open balance') &&
      tooMuch.body.includes('value="9500.00"') && tooMuch.body.includes('value="E2E-TOO-MUCH"'),
    'A payment above the open balance was not refused with the typed values kept',
  );
  await submitRedirect(
    owner,
    base,
    invLoc,
    [
      ['action', 'pay'],
      ['amount', '950.00'],
      ['method', 'bank_transfer'],
      ['reference', 'E2E-INV-PAY-1'],
    ],
    `${invLoc}?done=received`,
    'Invoice payment',
  );
  assert(textOf(await owner.html(invLoc)).includes('Paid'), 'Invoice did not transition to Paid');
  assert(
    textOf(await owner.html('/payments')).includes('E2E-INV-PAY-1'),
    'Payment missing on /payments',
  );

  // 3. Expense submit + saga advance + self-approval refusal + approver approval + payout
  const clerk = await signInPassword(base, 'clerk@acme.example', 'acme-demo-2026');
  const submittedLoc = await clerk.submit('/expenses/new', {
    title: 'E2E Conference Rail Ticket',
    merchant: 'Alpine Rail',
    category: 'Travel',
    incurredOn: '2026-04-09',
    amount: '215.00',
    currency: 'USD',
  });
  const expLoc = pageAfter(submittedLoc, /^\/expenses\/\d+$/, 'submitted', 'Expense submit');

  // Wait for background worker + expense-approval saga to advance submitted -> awaiting_approval.
  await eventually(
    async () => textOf(await owner.html(expLoc)),
    (txt) => txt.includes('Awaiting approval'),
    'Expense approval worker/saga did not advance expense to Awaiting approval',
  );

  // Owner submits own expense and verifies self-approval is blocked in UI AND POST!
  const ownExpense = await owner.submit('/expenses/new', {
    title: 'Owner Self Expense Check',
    merchant: 'Zurich Coffee',
    category: 'Meals',
    incurredOn: '2026-04-09',
    amount: '35.00',
    currency: 'USD',
  });
  const ownerExpLoc = pageAfter(
    ownExpense,
    /^\/expenses\/\d+$/,
    'submitted',
    'Owner expense submit',
  );
  const ownerExpText = textOf(await owner.html(ownerExpLoc));
  assert(
    ownerExpText.includes('You submitted this expense, so another approver must review it.'),
    'Self-approval UI notice missing on own expense',
  );
  const selfAttempt = await submitEntries(owner, base, ownerExpLoc, [
    ['action', 'decide'],
    ['decision', 'approved'],
    ['note', 'Self attempt'],
  ]);
  assert(
    selfAttempt.location === null && selfAttempt.body.includes('The change was refused'),
    'Self-approval POST was not refused!',
  );

  // Different approver approves clerk's expense, then Owner pays it out.
  const approver = await signInPassword(base, 'approver@acme.example', 'acme-demo-2026');
  assert(
    await approver.submit(expLoc, {
      action: 'decide',
      decision: 'approved',
      note: 'Verified receipt',
    }) === `${expLoc}?done=approved`,
    'Approver failed to approve expense',
  );
  assert(textOf(await owner.html(expLoc)).includes('Approved'), 'Expense did not reach Approved');
  assert(
    await owner.submit(expLoc, {
      action: 'pay',
      amountCents: '21500',
      method: 'wire',
      reference: 'E2E-EXP-PAY-1',
    }) === `${expLoc}?done=paid-out`,
    'Approved expense payout failed',
  );
  assert(textOf(await owner.html(expLoc)).includes('Paid'), 'Expense did not reach Paid');

  // 4. Custom role create -> assign -> verify permission enforcement
  const roleRes = await submitEntries(owner, base, '/team', [
    ['action', 'create-role'],
    ['name', 'Invoice Viewer E2E'],
    ['description', 'Reads only overview and invoices'],
    ['permissions', 'overview.read'],
    ['permissions', 'invoices.read'],
  ]);
  assert(
    roleRes.status === 303 && roleRes.location === '/team?done=role-created',
    'Custom role creation failed',
  );
  const teamHtml = await owner.html('/team');
  const customRoleId = /<option value="(\d+)">Invoice Viewer E2E<\/option>/.exec(teamHtml)?.[1];
  const auditorRowMatch = /auditor@acme\.example[\s\S]*?name="userId" value="([^"]+)"/.exec(
    teamHtml,
  );
  assert(
    customRoleId && auditorRowMatch?.[1],
    'Could not locate custom role or auditor userId on /team',
  );
  assert(
    await owner.submit('/team', {
      action: 'assign-role',
      userId: auditorRowMatch[1],
      roleId: customRoleId,
    }) === '/team?done=member-saved',
    'Assigning custom role failed',
  );

  const restrictedAuditor = await signInPassword(base, 'auditor@acme.example', 'acme-demo-2026');
  assert(
    textOf(await restrictedAuditor.html('/invoices')).includes('Invoices'),
    'Restricted auditor should read invoices',
  );
  assert(
    textOf(await restrictedAuditor.html('/webhooks')).includes('Permission required'),
    'Restricted auditor should be blocked on /webhooks',
  );

  // 5. CSV import with valid + invalid lines -> wait -> retry -> verify zero duplicates + CSV export download
  const tag = crypto.randomUUID().slice(0, 6);
  const csv = [
    'number,customer_name,customer_email,currency,due_date,description,amount',
    `INV-E2E-${tag}-1,Linden Health,finance@linden.example,USD,2026-08-15,Audit Q3,700.00`,
    `INV-E2E-${tag}-BAD,Broken Row,not-an-email,USD,bad-date,Broken,-12.00`,
    `INV-E2E-${tag}-2,Harbor Studio,ap@harbor.example,USD,2026-08-20,Advisory,450.00`,
  ].join('\n');
  const batchLoc = await owner.submit('/imports', {
    action: 'import',
    kind: 'invoices',
    fileName: `e2e-${tag}.csv`,
    csv,
  });
  assert(
    batchLoc !== null && /^\/imports\/\d+$/.test(batchLoc),
    `Import create failed (${batchLoc})`,
  );
  await eventually(
    async () => textOf(await owner.html(batchLoc)),
    (txt) =>
      txt.includes('Completed with errors') &&
      txt.includes('Imported 2') &&
      txt.includes('Rejected 1'),
    'CSV import worker did not complete with 2 imported and 1 rejected',
  );

  // Retry the exact same batch -> must stay Imported 2, Rejected 1 on Attempt #2!
  assert(await owner.submit(batchLoc, {}) === batchLoc, 'Import retry failed');
  await eventually(
    async () => textOf(await owner.html(batchLoc)),
    (txt) =>
      txt.includes('Attempt 2') &&
      txt.includes('Completed with errors') &&
      txt.includes('Imported 2') &&
      txt.includes('Rejected 1'),
    'Retried CSV import did not preserve exact 2 imported / 1 rejected counts',
  );

  // Generate & download CSV export
  assert(
    await owner.submit('/imports', { action: 'export', kind: 'invoices' }) === '/imports',
    'Export creation failed',
  );
  const exportHref = await eventually(
    async () => {
      const html = await owner.html('/imports');
      return /href="(\/imports\/exports\/\d+\/download)"/.exec(html)?.[1] ?? null;
    },
    (href): href is string => href !== null,
    'CSV export worker did not complete',
  );
  const dlRes = await owner.send(exportHref!);
  const dlCsv = await dlRes.text();
  assert(
    dlRes.status === 200 && dlCsv.includes(`INV-E2E-${tag}-1`) &&
      dlCsv.includes(`INV-E2E-${tag}-2`),
    'Export download missing imported invoices',
  );

  // 6. Append-only audit log verification. The log is paged, so each entry is looked up by its text.
  for (const entry of ['E2E-INV-PAY-1', 'Invoice Viewer E2E']) {
    const auditHtml = await owner.html(`/audit?${new URLSearchParams({ search: entry })}`);
    const rows = /<tbody[\s\S]*<\/tbody>/.exec(auditHtml)?.[0] ?? '';
    assert(
      textOf(auditHtml).includes('cannot be edited or deleted') &&
        textOf(rows).includes(entry) &&
        !auditHtml.includes('Edit entry') &&
        !auditHtml.includes('Delete entry') &&
        !/<(form|button)/.test(rows),
      `Audit log missing the immutable entry "${entry}"`,
    );
  }

  // 7. Signed local webhook delivery verification
  const webhooksHtml = await owner.html('/webhooks');
  const demoId = /name="action" value="send-test"[\s\S]*?name="webhookId" value="(\d+)"/.exec(
    webhooksHtml,
  )?.[1];
  assert(demoId, 'Local demo webhook send-test form not found on /webhooks');
  assert(
    await owner.submit('/webhooks', { action: 'send-test', webhookId: demoId }) ===
      '/webhooks?done=test-queued',
    'Webhook test send failed',
  );
  // The receiver checks the HMAC itself, so its own list has to report the delivery as verified.
  await eventually(
    async () => textOf(await owner.html('/webhooks')),
    (txt) =>
      txt.includes('Delivered') &&
      /Received by the local endpoint.*webhook\.test Verified/.test(txt) &&
      !txt.includes('Not verified'),
    'Local webhook delivery did not complete with HMAC verification',
  );

  // 8. Optional Playwright Chromium light/dark/390px visual check across all 8 screens
  if (Deno.env.get('FINANCE_BROWSER') === '1') {
    const script = new URL('../../../../../../tests/starters/finance/browser.mjs', import.meta.url);
    const { success, stdout, stderr } = await new Deno.Command('node', {
      args: [fromFileUrl(script), base],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    // The gate report keeps only the end of the output, so the reason belongs in the error itself.
    const report = new TextDecoder().decode(success ? stdout : stderr).trim();
    assert(success, `Finance Playwright light/dark/390px browser check failed:\n${report}`);
    console.log(report);
  }

  console.log(
    JSON.stringify({
      gate: 'finance.walkthrough',
      ok: true,
      auth: ['password', 'email-code', 'magic-link-interstitial', 'password-preserved'],
      invoice: 'created-issued-paid',
      expense: 'submitted-saga-self-approval-blocked-approved-paid',
      roles: 'custom-role-created-assigned-enforced',
      imports: 'valid-once-rejected-reported-retried-exported',
      audit: 'append-only-verified',
      webhooks: 'local-hmac-delivered',
      browser: Deno.env.get('FINANCE_BROWSER') === '1',
    }),
  );
}

if (import.meta.main) {
  const [appHost, appName] = Deno.args;
  if (!appHost || !appName) throw new Error('Expected apphost path and application name');
  try {
    await probeFinance(appHost, appName);
  } catch (error) {
    for (const resource of [appName, 'finance', 'workers']) {
      try {
        const res = await new Deno.Command('aspire', {
          args: ['logs', '--apphost', appHost, '--non-interactive', '--tail', '30', resource],
          stdout: 'piped',
          stderr: 'piped',
          signal: AbortSignal.timeout(5_000),
        }).output();
        const text = new TextDecoder().decode(res.stdout).trim();
        if (text) console.error(`--- aspire logs (${resource}) ---\n${text}`);
      } catch {
        // best-effort diagnostics only
      }
    }
    throw error;
  }
}
