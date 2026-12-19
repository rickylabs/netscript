/** A browser without JavaScript, for the walk-through of a generated application. */
const FAILURE_CEILING_MS = 120_000;

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function visibleHtml(source: string): string {
  return source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(
    /<style\b[^>]*>[\s\S]*?<\/style>/gi,
    '',
  );
}
/** A browser without JavaScript: it follows no redirect by itself and keeps its cookies. */
export function createVisitor(base: string) {
  const cookies = new Map<string, string>();
  const send = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(new URL(path, base), {
      ...init,
      headers: {
        ...init.headers,
        // A cookie of another program on this host must not break the app.
        cookie: ['=other', ...[...cookies].map(([name, value]) => `${name}=${value}`)].join('; '),
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      if (!value) {
        cookies.delete(name!);
        continue;
      }
      assert(/;\s*HttpOnly/i.test(cookie), `A script in the page can read the cookie ${name}`);
      assert(/;\s*SameSite=Lax/i.test(cookie), `Another site can send the cookie ${name}`);
      cookies.set(name!, value);
    }
    return response;
  };
  return {
    cookies,
    send,
    async html(path: string): Promise<string> {
      const response = await send(path);
      assert(response.status === 200, `${path}: expected HTTP 200, received ${response.status}`);
      return visibleHtml(await response.text());
    },
    async json(path: string): Promise<unknown> {
      const response = await send(path, { headers: { accept: 'application/json' } });
      assert(response.status === 200, `${path}: expected HTTP 200, received ${response.status}`);
      return await response.json();
    },
    /** Send a form of the app. Returns the address that the app opens next. */
    async submit(path: string, fields: Record<string, string> = {}): Promise<string | null> {
      const response = await send(path, {
        method: 'POST',
        headers: { origin: new URL(base).origin },
        body: new URLSearchParams(fields),
      });
      await response.body?.cancel();
      return response.status === 303 ? response.headers.get('location') : null;
    },
  };
}

export type Visitor = ReturnType<typeof createVisitor>;

/** The address that a page sends the visitor to, or null. */
export async function redirectOf(visitor: Visitor, path: string): Promise<string | null> {
  const response = await visitor.send(path);
  await response.body?.cancel();
  return response.status === 303 ? response.headers.get('location') : null;
}

/** Read again until the answer is the expected one. */
export async function eventually<T>(
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  failure: string,
): Promise<T> {
  const deadline = Date.now() + FAILURE_CEILING_MS;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (accept(value)) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(failure, { cause: lastError });
}
