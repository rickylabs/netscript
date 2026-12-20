import { assert, assertEquals, assertRejects } from '@std/assert';
import { renderAssistant } from './rendered-assistant.ts';

interface Mail {
  readonly mode: 'smtp' | 'inbox' | 'off';
  readonly from: { readonly email: string; readonly name: string };
  readonly inbox: readonly { readonly to: string; readonly text: string }[];
  readonly transport: {
    readonly provider: string;
    readonly routeIdentity: string;
    send(message: unknown, options?: unknown): Promise<unknown>;
  };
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
    appName: string;
    key: (purpose: string) => Promise<string>;
    identify: (userId: string, session: string) => Promise<undefined>;
    allowEmail?: (email: string) => boolean | string;
  }): Promise<{ signIn: SignIn }>;
}

interface LimitsModule {
  createPeopleGate(env: Record<string, string | undefined>): (email: string) => boolean | string;
}

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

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
      throw new Error(`Unsupported operator ${operator}`);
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
        const row = { id: crypto.randomUUID(), ...data };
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

function fakeMail(): { mail: Mail; sentTo: string[] } {
  const sentTo: string[] = [];
  const inbox: { to: string; text: string }[] = [];
  const mail: Mail = {
    mode: 'smtp',
    from: { email: 'app@example.com', name: 'my-assistant' },
    inbox,
    transport: {
      provider: 'test',
      routeIdentity: 'test',
      send(message: unknown) {
        const msg = message as {
          to: { email: string }[];
          text: string;
          idempotencyKey?: string;
        };
        for (const recipient of msg.to) {
          sentTo.push(recipient.email);
          inbox.unshift({ to: recipient.email, text: msg.text });
        }
        return Promise.resolve({
          status: 'provider_accepted',
          provider: 'test',
          routeIdentity: 'test',
          providerMessageId: crypto.randomUUID(),
          idempotencyKey: msg.idempotencyKey ?? crypto.randomUUID(),
          acceptedAt: Temporal.Now.instant(),
        });
      },
    },
  };
  return { mail, sentTo };
}

Deno.test('production sign-in enforces ASSISTANT_PEOPLE through shared createSignIn', async () => {
  await using assistant = await renderAssistant();
  const { createSignIn } = await assistant.load<SignInModule>(
    'services/assistant/src/adapters/sign-in.ts',
  );
  const { createPeopleGate } = await assistant.load<LimitsModule>(
    'services/assistant/src/domain/limits.ts',
  );
  const key = (purpose: string) => Promise.resolve(`${purpose}-`.padEnd(48, 'k'));

  // Without ASSISTANT_PEOPLE in production, requestCode refuses with no-email.
  {
    const { mail, sentTo } = fakeMail();
    const { signIn } = await createSignIn({
      database: memoryDatabase(),
      mail,
      appName: 'my-assistant',
      key,
      identify: () => Promise.resolve(undefined),
      allowEmail: createPeopleGate({ NODE_ENV: 'production' }),
    });
    const error = await assertRejects(() => signIn.requestCode('owner@example.com'), Error);
    assertEquals('reason' in error ? error.reason : undefined, 'no-email');
    assertEquals(sentTo, []);
  }

  // With ASSISTANT_PEOPLE, allowed addresses/domains receive codes; others get no email and cannot sign in.
  {
    const { mail, sentTo } = fakeMail();
    const database = memoryDatabase();
    const { signIn } = await createSignIn({
      database,
      mail,
      appName: 'my-assistant',
      key,
      identify: () => Promise.resolve(undefined),
      allowEmail: createPeopleGate({
        NODE_ENV: 'production',
        ASSISTANT_PEOPLE: 'owner@example.com, @team.example',
      }),
    });

    const denied = await signIn.requestCode('stranger@other.example');
    assertEquals(denied.expiresInMinutes, 10);
    assertEquals(sentTo, []);
    assertEquals((await database.authVerification.findMany()).length, 0);

    await signIn.requestCode('sam@team.example');
    assertEquals(sentTo, ['sam@team.example']);
    const code = /Your code is (\d{6})\./.exec(mail.inbox[0]?.text ?? '')?.[1] ?? '';
    assert(code.length === 6);
    const session = await signIn.signIn('sam@team.example', code);
    assert(session.accessToken.length > 0);
  }
});
