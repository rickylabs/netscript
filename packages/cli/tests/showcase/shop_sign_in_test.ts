import {
  assert,
  assertEquals,
  assertNotEquals,
  assertObjectMatch,
  assertRejects,
} from '@std/assert';
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import type { AuthenticatorPort } from '@netscript/service/auth';
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';

interface InboxMessage {
  readonly to: string;
  readonly text: string;
}
interface Mail {
  readonly mode: 'smtp' | 'inbox' | 'off';
  readonly inbox: readonly InboxMessage[];
}
interface SignIn {
  requestCode(email: string): Promise<{ expiresInMinutes: number }>;
  signIn(email: string, code: string): Promise<{ accessToken: string; expiresAt: string }>;
  signOut(session: string): Promise<void>;
}
interface SignInModule {
  createSignIn(options: {
    database: unknown;
    mail: Mail;
    shopName: string;
    key: (purpose: string) => Promise<string>;
  }): Promise<{ signIn: SignIn; authenticator: AuthenticatorPort }>;
}
interface MailModule {
  createMail(env: Record<string, string>): Mail;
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

/** Render the sign-in of the starter next to its contract and load both modules. */
async function loadModules(root: string): Promise<SignInModule & MailModule> {
  const starter = fromFileUrl(new URL('../../src/kernel/assets/starters/shop/', import.meta.url));
  const files = {
    'service/adapters/sign-in.ts': 'services/shop/src/adapters/sign-in.ts',
    'service/adapters/mail.ts': 'services/shop/src/adapters/mail.ts',
    'service/application/accounts.ts': 'services/shop/src/application/accounts.ts',
    'service/contract.ts': 'contracts/versions/v1/shop.contract.ts',
  };
  for (const [template, path] of Object.entries(files)) {
    const source = renderTemplate(await Deno.readTextFile(join(starter, `${template}.template`)), {
      projectName: 'my-shop',
      authProvider: 'sqlite',
    });
    const target = join(root, path);
    await Deno.mkdir(dirname(target), { recursive: true });
    // The files are outside the workspace here, so each package gets its address.
    await Deno.writeTextFile(
      target,
      source.replace(
        /from '((?:@netscript\/|@orpc\/|zod)[^']*)'/g,
        (_, specifier) => `from '${import.meta.resolve(specifier)}'`,
      ),
    );
  }
  const load = (path: string) => import(toFileUrl(join(root, path)).href);
  const [signIn, mail] = await Promise.all([
    load(files['service/adapters/sign-in.ts']),
    load(files['service/adapters/mail.ts']),
  ]);
  return { ...signIn, ...mail };
}

const LOCAL = { NETSCRIPT_CORS_ORIGINS: 'http://localhost:5173, http://127.0.0.1:8000' };

Deno.test('the sign-in of the shop starter', async (t) => {
  const root = await Deno.makeTempDir({ prefix: 'shop-sign-in-' });
  try {
    const { createMail, createSignIn } = await loadModules(root);
    const start = async (env: Record<string, string> = LOCAL) => {
      const database = memoryDatabase();
      const mail = createMail(env);
      const key = (purpose: string) => Promise.resolve(`${purpose}-`.padEnd(48, 'key'));
      const { signIn, authenticator } = await createSignIn({
        database,
        mail,
        shopName: 'my-shop',
        key,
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
      const seller = { id: 1, name: 'First seller' };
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
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
