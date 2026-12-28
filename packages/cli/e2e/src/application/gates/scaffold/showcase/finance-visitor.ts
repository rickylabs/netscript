/** What a person does on the pages of the finance starter: sends forms, signs in and signs out. */
import { assert, createVisitor, redirectOf, visibleHtml, type Visitor } from './visitor.ts';

/** The text of a page, without its elements. */
export const textOf = (html: string) =>
  visibleHtml(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Sends a form and does not follow its answer. */
export async function submitEntries(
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

/** Sends a form that has to open the expected page. */
export async function submitRedirect(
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
export function pageAfter(
  location: string | null,
  page: RegExp,
  done: string,
  label: string,
): string {
  const [path, query] = (location ?? '').split('?');
  assert(page.test(path) && query === `done=${done}`, `${label} failed (${location})`);
  return path;
}

/** A new visitor with the session of an account. */
export async function signInPassword(
  base: string,
  email: string,
  password: string,
): Promise<Visitor> {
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

/** Ends the session of a visitor. */
export async function signOut(visitor: Visitor, base: string): Promise<void> {
  const res = await submitEntries(visitor, base, '/sign-out', []);
  assert(res.status === 303 && res.location === '/sign-in', `Sign-out failed (${res.status})`);
}
