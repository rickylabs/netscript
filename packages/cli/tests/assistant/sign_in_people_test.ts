import { assert, assertEquals, assertRejects } from '@std/assert';
import { join } from '@std/path';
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

interface DatabaseTestModule {
  readonly appSchema: { readonly authVerifications: Record<string, unknown> };
  openTestDatabase(file: string): Promise<{
    readonly spaces: {
      readonly app: {
        execute<T>(fn: (d: unknown) => Promise<T>): Promise<T>;
      };
    };
    close(): Promise<void>;
  }>;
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
  const { appSchema, openTestDatabase } = await assistant.load<DatabaseTestModule>(
    'database/mod.ts',
  );
  const key = (purpose: string) => Promise.resolve(`${purpose}-`.padEnd(48, 'k'));

  // Without ASSISTANT_PEOPLE in production, requestCode refuses with no-email.
  {
    const database = await openTestDatabase(join(assistant.root, 'closed.db'));
    try {
      const { mail, sentTo } = fakeMail();
      const { signIn } = await createSignIn({
        database,
        mail,
        appName: 'my-assistant',
        key,
        identify: () => Promise.resolve(undefined),
        allowEmail: createPeopleGate({ NODE_ENV: 'production' }),
      });
      const error = await assertRejects(() => signIn.requestCode('owner@example.com'), Error);
      assertEquals('reason' in error ? error.reason : undefined, 'no-email');
      assertEquals(sentTo, []);
    } finally {
      await database.close();
    }
  }

  // With ASSISTANT_PEOPLE, allowed addresses/domains receive codes; others get no email and cannot sign in.
  {
    const database = await openTestDatabase(join(assistant.root, 'open.db'));
    try {
      const { mail, sentTo } = fakeMail();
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
      const verifications = await database.spaces.app.execute(async (d) =>
        await (d as { select(): { from(t: unknown): Promise<unknown[]> } })
          .select()
          .from(appSchema.authVerifications)
      );
      assertEquals(verifications.length, 0);

      await signIn.requestCode('sam@team.example');
      assertEquals(sentTo, ['sam@team.example']);
      const code = /Your code is (\d{6})\./.exec(mail.inbox[0]?.text ?? '')?.[1] ?? '';
      assert(code.length === 6);
      const session = await signIn.signIn('sam@team.example', code);
      assert(session.accessToken.length > 0);
    } finally {
      await database.close();
    }
  }
});
