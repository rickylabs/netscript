// A local mail server for tests. It treats a repeated idempotency key like the Resend API:
// the first request sends the mail, a repeat returns the same ID. The argument is the number of
// requests that it refuses first.
const sent = new Map<string, string>();
let refusals = Number(Deno.args[0] ?? 0);

Deno.serve({ port: 8025 }, async (request) => {
  const time = new Date().toISOString().slice(11, 23);
  const key = request.headers.get('idempotency-key') ?? 'none';
  const { to } = await request.json();
  if (refusals-- > 0) {
    console.log(time, key, '503');
    return new Response('{}', { status: 503 });
  }
  const known = sent.get(key);
  const id = known ?? crypto.randomUUID();
  sent.set(key, id);
  console.log(time, key, to, known ? 'repeat, not sent again' : 'sent');
  return Response.json({ id });
});
