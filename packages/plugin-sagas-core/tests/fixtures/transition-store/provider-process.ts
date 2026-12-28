/** Drain child stderr while retaining at most the final 8 KiB. */
export async function stderrTail(stream: ReadableStream<Uint8Array>): Promise<string> {
  let tail = new Uint8Array(0);
  for await (const chunk of stream) {
    const incoming = chunk.slice(-8192);
    const retained = tail.slice(-Math.max(0, 8192 - incoming.length));
    const next = new Uint8Array(Math.min(8192, tail.length + incoming.length));
    if (incoming.length === 8192) next.set(incoming);
    else {
      next.set(retained);
      next.set(incoming, retained.length);
    }
    tail = next;
  }
  return new TextDecoder().decode(tail);
}
