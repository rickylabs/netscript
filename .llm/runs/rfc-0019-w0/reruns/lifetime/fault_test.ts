import { strict as assert } from 'node:assert';
import { withheld } from './fault.ts';

function frame(type: string, payload: string) {
  const data = new TextEncoder().encode(payload);
  return Uint8Array.from([type.charCodeAt(0), 0, 0, 0, data.length + 4, ...data]);
}
Deno.test('lost acknowledgement proof requires the exact terminal command and idle state across arbitrary chunk boundaries', () => {
  for (const terminal of ['COMMIT', 'ROLLBACK'] as const) {
    const complete = frame('C', terminal + '\0');
    const idle = frame('Z', 'I');
    const reply = Uint8Array.from([...complete, ...idle]);
    for (let i = 1; i < reply.length; i++) {
      const observe = withheld(terminal);
      assert.equal(observe(reply.slice(0, i)), undefined);
      assert.equal(observe(reply.slice(i)), terminal + ' / idle');
    }
    assert.throws(() => withheld(terminal)(idle));
    assert.throws(() =>
      withheld(terminal)(frame('C', terminal === 'COMMIT' ? 'ROLLBACK\0' : 'COMMIT\0'))
    );
    assert.throws(() => withheld(terminal)(frame('E', 'error')));
    for (const state of ['T', 'E']) {
      const observe = withheld(terminal);
      assert.equal(observe(complete), undefined);
      assert.throws(() => observe(frame('Z', state)));
    }
  }
});
