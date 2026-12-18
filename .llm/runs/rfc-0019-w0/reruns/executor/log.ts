import { strict as assert } from 'node:assert';

// Record complete tenant commands, rejected statements and error classes, without binding data.
export function logFile(file: string) {
  const size = () => Deno.statSync(file).size;
  let offset = size();
  function take(...pids: number[]) {
    const data = Deno.readFileSync(file);
    const lines = new TextDecoder().decode(data.subarray(offset)).split('\n');
    offset = data.length;
    const groups = pids.map(() => [] as string[]);
    let last = 0;
    for (const line of lines) {
      const m = /\[(\d+)\] (LOG|ERROR|FATAL|STATEMENT):\s+(.*)$/.exec(line);
      if (!m) continue;
      const [, pid, level, message] = m;
      const sql = /^00000: (?:statement|execute [^:]+): (.+)$/i.exec(message);
      if (level === 'LOG' && !sql) continue;
      const idx = pids.indexOf(Number(pid));
      assert(idx >= last, 'unexpected session or interleaved statements');
      last = idx;
      const events = groups[idx];
      if (level === 'LOG') events.push(sql![1]);
      else if (level === 'STATEMENT') events.push('STATEMENT ' + message);
      else if (
        level === 'ERROR' &&
        message.startsWith('23505: duplicate key value violates unique constraint')
      ) events.push('ERROR 23505');
      else {
        assert.equal(level, 'ERROR');
        assert.equal(message, '57014: canceling statement due to user request');
        events.push('ERROR ' + message);
      }
    }
    return groups;
  }
  return { size, take };
}
