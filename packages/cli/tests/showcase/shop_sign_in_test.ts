import {
  assert,
  assertEquals,
  assertNotEquals,
  assertObjectMatch,
  assertRejects,
} from '@std/assert';
import { join } from '@std/path';
import type { AuthenticatorPort, Principal } from '@netscript/service/auth';
import { renderApp, type RenderedShop, renderService } from './rendered-shop.ts';

interface InboxMessage {
  readonly to: string;
  readonly text: string;
}
interface Mail {
  readonly mode: 'smtp' | 'inbox' | 'off';
  readonly inbox: readonly InboxMessage[];
  readonly transport: { send(message: unknown, options?: unknown): Promise<unknown> };
}
interface SignIn {
  requestCode(email: string): Promise<{ expiresInMinutes: number }>;
  signIn(email: string, code: string): Promise<{ accessToken: string; expiresAt: string }>;
  signOut(session: string): Promise<void>;
}
type Identify = (userId: string, session: string) => Promise<Principal | undefined>;
interface AccountsModule {
  createPrismaAccounts(database: unknown): { identify: Identify };
}
interface SignInModule {
  createSignIn(options: {
    database: unknown;
    mail: Mail;
    appName: string;
    key: (purpose: string) => Promise<string>;
    identify: Identify;
  }): Promise<{ signIn: SignIn; authenticator: AuthenticatorPort }>;
}
interface MailModule {
  createMail(env: Record<string, string>): Mail;
}

interface SessionModule {
  isLocalRequest(request: Request): boolean;
  isSameOrigin(request: Request): boolean;
}

interface AccountPagesModule {
  requestedPage(request: Request): string | undefined;
}
interface SignInPagesModule {
  requireAccount(request: Request): Promise<{ email: string } | Response>;
  openSignIn(request: Request): Promise<{ step: string } | Response>;
  submitSignIn(request: Request): Promise<{ step: string } | Response>;
}
interface StubService {
  service: { get(): Promise<unknown> };
}

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** The Prisma calls of the sign-in, on rows in memory. */
function memoryDatabase() {
  const value = (field: unknown) => field instanceof Date ? field.getTime() : field;
  const passes = (field: unknown, rule: unknown): boolean => {
    if (rule === null || typeof rule !== 'object' || rule instanceof Date) {
      return value(field) === value(rule);
    }
    return Object.entries(rule).every(([operator, expected]) => {
      const [left, right] = [value(field), value(expected)] as [number, number];
      if (operator === 'equals') return left === right;
      if (operator === 'not') return !passes(field, expected);
      if (operator === 'in') return (expected as unknown[]).includes(field);
      if (operator === 'lt') return left < right;
      if (operator === 'lte') return left <= right;
      if (operator === 'gt') return left > right;
      if (operator === 'gte') return left >= right;
      throw new Error(`The test database does not know "${operator}".`);
    });
  };
  const matches = (row: Row, where: Where = {}): boolean =>
    Object.entries(where).every(([key, rule]) => {
      if (key === 'AND') return (rule as Where[]).every((part) => matches(row, part));
      if (key === 'OR') return (rule as Where[]).some((part) => matches(row, part));
      return passes(row[key], rule);
    });
  const table = () => {
    let rows: Row[] = [];
    const find = ({ where }: { where?: Where } = {}) =>
      Promise.resolve(rows.filter((row) => matches(row, where)));
    const remove = async (args: { where?: Where }) => {
      const found = await find(args);
      rows = rows.filter((row) => !found.includes(row));
      return found;
    };
    const update = async ({ where, data }: { where: Where; data: Row }) =>
      (await find({ where })).map((row) => Object.assign(row, data));
    return {
      create: ({ data }: { data: Row }) => {
        const row = { id: crypto.randomUUID(), memberships: [], ...data };
        rows.push(row);
        return Promise.resolve(row);
      },
      findMany: find,
      findFirst: async (args: { where: Where }) => (await find(args))[0] ?? null,
      findUnique: async (args: { where: Where }) => (await find(args))[0] ?? null,
      count: async (args: { where: Where }) => (await find(args)).length,
      update: async (args: { where: Where; data: Row }) => (await update(args))[0] ?? null,
      updateMany: async (args: { where: Where; data: Row }) => ({
        count: (await update(args)).length,
      }),
      delete: async (args: { where: Where }) => (await remove(args))[0] ?? null,
      deleteMany: async (args: { where: Where }) => ({ count: (await remove(args)).length }),
    };
  };
  return {
    authUser: table(),
    authSession: table(),
    authAccount: table(),
    authVerification: table(),
  };
}

/** Load the sign-in of the starter. */
async function loadModules(
  shop: RenderedShop,
): Promise<SignInModule & MailModule & AccountsModule> {
  const load = <T>(path: string) => shop.load<T>(`services/shop/src/${path}`);
  return {
    ...await load<SignInModule>('adapters/sign-in.ts'),
    ...await load<MailModule>('adapters/mail.ts'),
    ...await load<AccountsModule>('adapters/prisma-accounts.ts'),
  };
}

const LOCAL = { NETSCRIPT_CORS_ORIGINS: 'http://localhost:5173, http://127.0.0.1:8000' };

Deno.test('the sign-in of the shop starter', async (t) => {
  await using shop = await renderService([
    'adapters/sign-in.ts',
    'adapters/mail.ts',
    'adapters/prisma-accounts.ts',
    'application/accounts.ts',
    'application/sign-in.ts',
  ]);
  const { createMail, createPrismaAccounts, createSignIn } = await loadModules(shop);
  const start = async (env: Record<string, string> = LOCAL, send?: Mail['transport']['send']) => {
    const database = memoryDatabase();
    const local = createMail(env);
    const mail = send ? { ...local, transport: { ...local.transport, send } } : local;
    const key = (purpose: string) => Promise.resolve(`${purpose}-`.padEnd(48, 'key'));
    const { signIn, authenticator } = await createSignIn({
      database,
      mail,
      appName: 'my-shop',
      key,
      identify: createPrismaAccounts(database).identify,
    });
    const newCode = async (email: string) => {
      await signIn.requestCode(email);
      const message = mail.inbox.find(({ to }) => to === email);
      return /Your code is (\d{6})\./.exec(message?.text ?? '')?.[1] ?? '';
    };
    const person = async (token: string) => {
      const headers = new Headers({ authorization: `Bearer ${token}` });
      const result = await authenticator.authenticate({
        method: 'GET',
        path: '/',
        header: (name) => headers.get(name) ?? undefined,
        headers: () => headers,
        cookie: () => undefined,
      });
      return result.ok ? result.principal : undefined;
    };
    return { database, signIn, newCode, person };
  };
  const refused = async (action: Promise<unknown>, reason: string) => {
    const error = await assertRejects(() => action, Error);
    assertEquals('reason' in error ? error.reason : error, reason);
  };

  await t.step('a code opens a session until the person signs out', async () => {
    const { database, signIn, newCode, person } = await start();
    const email = 'maya@example.com';
    const session = await signIn.signIn(email, await newCode(email));
    const customer = await person(session.accessToken);
    assertEquals(customer?.roles, ['customer']);

    // The same session gets access when the person starts to work for a seller.
    const seller = { id: 1, name: 'First seller', currency: 'USD' };
    await database.authUser.updateMany({
      where: { email },
      data: { memberships: [{ seller }] },
    });
    const staff = await person(session.accessToken);
    assertEquals(staff?.roles, ['staff']);
    assertObjectMatch({ ...staff?.claims }, { account: { id: staff?.subject, email, seller } });

    assertEquals(await person(`${session.accessToken}x`), undefined);
    await signIn.signOut(String(staff?.claims.session));
    assertEquals(await person(session.accessToken), undefined);
  });

  await t.step('a code works once, for its own address', async () => {
    const { signIn, newCode } = await start();
    const code = await newCode('maya@example.com');
    const wrong = code === '000000' ? '111111' : '000000';
    await refused(signIn.signIn('maya@example.com', wrong), 'wrong-code');
    await refused(signIn.signIn('jonas@example.com', code), 'wrong-code');
    assert((await signIn.signIn('maya@example.com', code)).accessToken);
    await refused(signIn.signIn('maya@example.com', code), 'wrong-code');
  });

  await t.step('three wrong tries end a code', async () => {
    const { signIn, newCode } = await start();
    const code = await newCode('maya@example.com');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let count = 0; count < 3; count++) {
      await refused(signIn.signIn('maya@example.com', wrong), 'wrong-code');
    }
    await refused(signIn.signIn('maya@example.com', code), 'wrong-code');
  });

  await t.step('each call learns whether its own email was sent', async () => {
    const first = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let calls = 0;
    const { signIn } = await start(LOCAL, async () => {
      if (++calls > 1) return { status: 'provider_accepted', provider: 'test' };
      started.resolve();
      await first.promise;
      throw new Error('The connection broke.');
    });
    const lost = signIn.requestCode('maya@example.com');
    await started.promise;
    assertEquals(await signIn.requestCode('maya@example.com'), { expiresInMinutes: 10 });
    first.resolve();
    await refused(lost, 'no-email');
    assertEquals(calls, 2);
  });

  await t.step('a database that does not answer ends no session', async () => {
    const { database, signIn, newCode, person } = await start();
    const email = 'maya@example.com';
    const { accessToken } = await signIn.signIn(email, await newCode(email));
    const { findFirst, findUnique, findMany } = database.authSession;
    const broken = () => Promise.reject(new Error('password=secret'));
    Object.assign(database.authSession, {
      findFirst: broken,
      findUnique: broken,
      findMany: broken,
    });
    const error = await assertRejects(() => person(accessToken), Error);
    assert(!error.message.includes('secret'));
    Object.assign(database.authSession, { findFirst, findUnique, findMany });
    assertEquals((await person(accessToken))?.roles, ['customer']);
  });

  await t.step('the database keeps no readable code', async () => {
    const { database, newCode } = await start();
    const code = await newCode('maya@example.com');
    const saved = JSON.stringify(await database.authVerification.findMany());
    assertNotEquals(saved, '[]');
    assert(!saved.includes(code), saved);
  });

  await t.step('each address has a limit of codes and of tries', async () => {
    const { signIn, newCode } = await start();
    for (let count = 0; count < 5; count++) await newCode('maya@example.com');
    await refused(signIn.requestCode('maya@example.com'), 'too-many-tries');
    assert(await newCode('jonas@example.com'));
    for (let count = 0; count < 10; count++) {
      await refused(signIn.signIn('aiko@example.com', '000000'), 'wrong-code');
    }
    await refused(signIn.signIn('aiko@example.com', '000000'), 'too-many-tries');
  });

  await t.step('email stays local only when every web app is local', async () => {
    const smtp = { SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'shop@example.com' };
    assertEquals(createMail(LOCAL).mode, 'inbox');
    assertEquals(createMail({ ...LOCAL, ...smtp }).mode, 'smtp');
    assertEquals(createMail({}).mode, 'off');
    assertEquals(createMail({ ...LOCAL, NODE_ENV: 'production' }).mode, 'off');
    const published = {
      NETSCRIPT_CORS_ORIGINS: 'http://localhost:8000,https://shop.example.com',
    };
    assertEquals(createMail(published).mode, 'off');
    const { signIn } = await start(published);
    await refused(signIn.requestCode('maya@example.com'), 'no-email');
  });
});

Deno.test('the app of the shop starter knows its own forms and its own computer', async () => {
  await using app = await renderApp(['lib/session.ts']);
  const { isLocalRequest, isSameOrigin } = await app.load<SessionModule>(
    'apps/web/lib/session.ts',
  );
  const request = (url: string, headers: Record<string, string> = {}) =>
    new Request(url, { headers });
  const sent = (origin: string, url: string) => isSameOrigin(request(url, { origin }));
  assert(sent('http://localhost:5173', 'http://localhost:5173/sign-in'));
  assert(sent('https://shop.example.com', 'https://shop.example.com/sign-in'));
  assert(sent('https://shop.example.com', 'http://shop.example.com/sign-in'));
  assert(!sent('http://shop.example.com', 'https://shop.example.com/sign-in'));
  assert(!sent('https://other.example.com', 'https://shop.example.com/sign-in'));
  assert(!sent('null', 'http://localhost:5173/sign-in'));
  assert(!isSameOrigin(request('http://localhost:5173/sign-in')));

  assert(isLocalRequest(request('http://localhost:5173/inbox')));
  assert(isLocalRequest(request('http://[::1]:5173/inbox')));
  assert(!isLocalRequest(request('http://shop.example.com/inbox')));
  for (const name of ['forwarded', 'x-forwarded-for', 'x-real-ip']) {
    assert(!isLocalRequest(request('http://localhost:5173/inbox', { [name]: '203.0.113.7' })));
  }
});

Deno.test('the app of the shop starter opens the right page around the sign-in', async (t) => {
  await using app = await renderApp(
    ['session', 'calls', 'account', 'sign-in'].map((name) => `lib/${name}.ts`),
  );
  const lib = join(app.root, 'apps/web/lib');
  await Deno.writeTextFile(
    join(lib, 'shop.ts'),
    `export const service = { get: () => Promise.resolve() };
     export const shopClient = () => ({ client: { account: service }, context: {} });`,
  );
  await Deno.writeTextFile(
    join(lib, 'scaffold-service-context.ts'),
    'export const localServices = new Map();',
  );
  const { service } = await app.load<StubService>('apps/web/lib/shop.ts');
  const { requestedPage } = await app.load<AccountPagesModule>('apps/web/lib/account.ts');
  const { requireAccount, openSignIn, submitSignIn } = await app.load<SignInPagesModule>(
    'apps/web/lib/sign-in.ts',
  );

  const request = (
    path: string,
    { cookie = '', ...init }: RequestInit & { cookie?: string } = {},
  ) => new Request(`http://localhost:5173${path}`, { headers: { cookie }, ...init });
  const cookie = 'my-shop_session=token';
  const staff = { email: 'owner@example.com', seller: { id: 1 } };
  const customer = { email: 'maya@example.com', seller: null };
  const target = (answer: unknown) => {
    assert(answer instanceof Response);
    assertEquals(answer.status, 303);
    return answer.headers.get('location');
  };

  await t.step('a page after the sign-in belongs to this app', () => {
    const page = (next: string) =>
      requestedPage(request(`/sign-in?${new URLSearchParams({ next })}`));
    assertEquals(page('/admin/orders?status=paid'), '/admin/orders?status=paid');
    assertEquals(page('/orders'), '/orders');
    for (
      const next of [
        'https://other.example.com/admin',
        '//other.example.com/admin',
        '/\\other.example.com/admin',
        'javascript:alert(1)',
        '/administration',
        '/sign-in',
        '',
      ]
    ) assertEquals(page(next), undefined, next);
  });

  await t.step('a private page needs a session that the service knows', async () => {
    service.get = () => Promise.resolve(staff);
    assertEquals(await requireAccount(request('/admin', { cookie })), staff);
    assertEquals(
      target(await requireAccount(request('/admin/orders?status=paid'))),
      '/sign-in?next=%2Fadmin%2Forders%3Fstatus%3Dpaid',
    );
    assertEquals(target(await requireAccount(request('/admin', { method: 'POST' }))), '/sign-in');
    service.get = () => Promise.reject({ status: 401 });
    assertEquals(
      target(await requireAccount(request('/admin', { cookie }))),
      '/sign-in?next=%2Fadmin',
    );
  });

  await t.step('a service that is down is not a missing session', async () => {
    service.get = () => Promise.reject(new TypeError('connection refused'));
    const answer = await requireAccount(request('/no-access', { cookie }));
    assert(answer instanceof Response);
    assertEquals([answer.status, answer.headers.get('cache-control')], [503, 'no-store']);
    assertObjectMatch(await openSignIn(request('/sign-in', { cookie })), { step: 'email' });
  });

  await t.step('the sign-in page leaves people who are signed in', async () => {
    const open = (account: unknown, path = '/sign-in') => {
      service.get = () => Promise.resolve(account);
      return openSignIn(request(path, { cookie }));
    };
    assertEquals(target(await open(staff)), '/admin');
    assertEquals(target(await open(customer)), '/orders');
    assertEquals(target(await open(staff, '/sign-in?next=/admin/products')), '/admin/products');
    const waiting = request('/sign-in', { cookie: 'my-shop_sign_in=maya%40example.com' });
    assertObjectMatch(await openSignIn(waiting), { step: 'code', email: 'maya@example.com' });
  });

  await t.step('a form of another site is refused', async () => {
    const answer = await submitSignIn(
      new Request('http://localhost:5173/sign-in', {
        method: 'POST',
        headers: { origin: 'https://other.example.com' },
        body: new URLSearchParams({ email: 'maya@example.com' }),
      }),
    );
    assert(answer instanceof Response);
    assertEquals(answer.status, 403);
  });
});
