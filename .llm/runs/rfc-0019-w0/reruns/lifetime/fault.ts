import { strict as assert } from 'node:assert';

// Plaintext, local, disposable PG only. Arm at an idle protocol boundary before sending
// transaction control. Withhold the entire reply, including CommandComplete and ReadyForQuery.
export function withheld(expected: 'COMMIT' | 'ROLLBACK') {
  let pending: Uint8Array = new Uint8Array();
  let completed = false;
  return (chunk: Uint8Array) => {
    pending = Uint8Array.from([...pending, ...chunk]);
    while (pending.length >= 5) {
      const n = new DataView(pending.buffer, pending.byteOffset).getUint32(1);
      assert(n >= 4 && n < 8192);
      if (pending.length < n + 1) break;
      const type = String.fromCharCode(pending[0]);
      const payload = pending.subarray(5, n + 1);
      pending = pending.subarray(n + 1);
      if (type === 't' && !completed) {
        assert.deepEqual([...payload], [0, 0]);
        continue;
      }
      if (type === 'C') {
        assert(!completed);
        assert.equal(new TextDecoder().decode(payload), expected + '\0');
        completed = true;
      } else if (type === 'Z') {
        assert(completed);
        assert.deepEqual([...payload], [73]); // I = idle, outside a transaction
        assert.equal(pending.length, 0);
        return expected + ' / idle';
      } else {
        // ParseComplete, BindComplete or NoData from extended query mode.
        assert(!completed && ['1', '2', 'n'].includes(type) && payload.length === 0);
      }
    }
    return undefined;
  };
}

export function disconnect(url: string) {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.searchParams.get('sslmode'), 'disable');
  const port = Number(target.port);
  const listener = Deno.listen({ hostname: target.hostname, port: 0 });
  target.port = String(listener.addr.port);
  const live = new Set<Deno.TcpConn>();
  const jobs: Promise<void>[] = [];
  let parse: ReturnType<typeof withheld> | undefined;
  let proof: string | undefined;
  let failure: unknown;
  async function relay(front: Deno.TcpConn) {
    live.add(front);
    const back = await Deno.connect({ hostname: '127.0.0.1', port });
    live.add(back);
    const cut = () => {
      for (const socket of [front, back]) {
        if (live.delete(socket)) socket.close();
      }
    };
    const filter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, output) {
        if (!parse) return output.enqueue(chunk);
        try {
          proof = parse(chunk);
          if (proof) {
            parse = undefined;
            cut();
          }
        } catch (error) {
          failure = error;
          cut();
        }
      },
    });
    try {
      await Promise.race([
        front.readable.pipeTo(back.writable),
        back.readable.pipeThrough(filter).pipeTo(front.writable),
      ]);
    } catch {
      // Both sockets are closed intentionally. A transport exception alone proves nothing.
    } finally {
      cut();
    }
  }
  const serving = (async () => {
    for await (const conn of listener) jobs.push(relay(conn));
  })();
  return {
    url: target.href,
    arm(terminal: 'COMMIT' | 'ROLLBACK') {
      assert.equal(live.size, 2);
      assert(!parse && !proof);
      parse = withheld(terminal);
    },
    evidence() {
      if (failure) throw failure;
      assert(proof);
      return proof;
    },
    async close() {
      listener.close();
      await serving;
      for (const conn of live) conn.close();
      live.clear();
      await Promise.all(jobs);
    },
  };
}
