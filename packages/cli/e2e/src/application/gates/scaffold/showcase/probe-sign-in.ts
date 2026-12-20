/** The sign-in that every starter shares. */
import { assert, createVisitor, type Visitor } from './visitor.ts';

/** Sign in as a person does: ask for a code, read it in the local inbox and enter it. */
export async function signIn(base: string, email: string, next: string): Promise<Visitor> {
  const visitor = createVisitor(base);
  const page = `/sign-in?${new URLSearchParams({ next })}`;
  assert(await visitor.submit(page, { email }) === page, 'The app did not send a sign-in code');
  assert((await visitor.html(page)).includes(email), 'Sign-in did not ask for the code');
  const code = /Your code is (\d{6})/.exec(await visitor.html('/inbox'))?.[1];
  assert(code, 'The local inbox has no sign-in code');
  const wrong = code === '000000' ? '111111' : '000000';
  assert(await visitor.submit(page, { code: wrong }) === null, 'Sign-in accepted a wrong code');
  assert(await visitor.submit(page, { code }) === next, 'Sign-in refused its own code');
  return visitor;
}

/** The forms and the local inbox answer only the app itself on this computer. */
export async function probeSignInRequests(base: string): Promise<void> {
  const visitor = createVisitor(base);
  const status = async (path: string, init?: RequestInit) => {
    const response = await visitor.send(path, init);
    await response.body?.cancel();
    return response.status;
  };
  const form = {
    method: 'POST',
    headers: { origin: 'https://other.example' },
    body: new URLSearchParams({ email: 'owner@example.com' }),
  };
  assert(await status('/sign-in', form) === 403, 'Sign-in accepted a form of another site');
  assert(await status('/inbox') === 200, 'The local inbox did not open');
  assert(
    await status('/inbox', { headers: { 'x-forwarded-for': '203.0.113.7' } }) === 404,
    'The local inbox opened through a proxy',
  );
}
