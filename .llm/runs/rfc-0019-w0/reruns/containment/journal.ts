import { strict as assert } from 'node:assert';

// pg_ctl -l redirects the disposable server's stderr to this file. Only the tenant
// role logs all SQL. Include parse/permission failures that precede execution.
export function journal(file: string) {
  let cursor = Deno.statSync(file).size;
  const backends = new Set<string>();
  function take() {
    const bytes = Deno.readFileSync(file);
    const lines = new TextDecoder().decode(bytes.subarray(cursor)).split('\n');
    cursor = bytes.length;
    const events: string[] = [];
    for (const line of lines) {
      const m = /\[(\d+)\] (LOG|ERROR|STATEMENT):\s+(.*)$/.exec(line);
      if (!m) continue;
      const [, pid, level, message] = m;
      const sql = /^00000: (?:statement|execute [^:]+): (.+)$/i.exec(message);
      if (level === 'LOG' && !sql) continue;
      backends.add(pid);
      if (level === 'ERROR') {
        assert.match(message, /^42501: permission denied/);
        events.push('ERROR 42501');
      } else if (level === 'STATEMENT') {
        events.push('DENIED ' + message);
      } else {
        events.push(sql![1]);
      }
    }
    return events;
  }
  return {
    take,
    size: () => Deno.statSync(file).size,
    connections: () => backends.size,
  };
}
