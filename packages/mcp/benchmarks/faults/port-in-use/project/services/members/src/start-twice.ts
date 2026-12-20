// Holds a free port, as another process does, and starts the service on it.
const other = Deno.listen({ hostname: '0.0.0.0', port: 0 });
const PORT = String(other.addr.port);
const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
  args: ['run', '-A', 'services/members/src/status.ts'],
  env: { PORT },
}).output();
other.close();
const text = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
console.log(text.replaceAll(PORT, '<port>'));
Deno.exit(code || 1);
